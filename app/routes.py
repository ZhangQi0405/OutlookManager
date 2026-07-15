"""
FastAPI路由端点模块

定义应用的所有 API 端点，包括用户鉴权、账户管理、邮件操作、缓存控制等
"""

import logging
from contextlib import asynccontextmanager
from typing import AsyncGenerator, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session

from app.account_service import (
    delete_account_from_db,
    get_account_credentials,
    get_all_accounts,
    get_preset_tags,
    save_account_credentials,
    save_preset_tags,
    update_account_tags,
)
from app.admin_routes import admin_router
from app.admin_service import ensure_admin_exists
from app.auth import get_access_token
from app.auth_service import get_current_user, login_user, register_user
from app.cache import clear_email_cache
from app.database import get_db, init_db
from app.email_service import download_email_attachment, get_email_details, list_emails
from app.models import (
    AccountCredentials,
    AccountListResponse,
    AccountResponse,
    DualViewEmailResponse,
    EmailDetailsResponse,
    EmailListResponse,
    PresetTagsRequest,
    PresetTagsResponse,
    ReadEmailDB,
    TokenResponse,
    UpdateTagsRequest,
    UserInfo,
    UserLogin,
    UserRegister,
)

logger = logging.getLogger(__name__)


# ============================================================================
# FastAPI应用生命周期管理
# ============================================================================

@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    """
    FastAPI应用生命周期管理

    处理应用启动和关闭时的资源管理
    """
    # 应用启动 - 初始化数据库
    logger.info("Starting Outlook Email Management System (Microsoft Graph)...")

    try:
        init_db()
        logger.info("Database initialized successfully.")
        # 初始化管理员记录
        from app.database import SessionLocal
        db = SessionLocal()
        try:
            ensure_admin_exists(db)
        finally:
            db.close()
    except Exception as e:
        logger.error(f"Database initialization failed: {e}")

    yield

    # 应用关闭
    logger.info("Shutting down Outlook Email Management System...")
    logger.info("Application shutdown complete.")


# ============================================================================
# FastAPI应用实例
# ============================================================================

app = FastAPI(
    title="Outlook邮件API服务",
    description="基于FastAPI和Microsoft Graph的邮件管理系统",
    version="2.1.0",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 挂载静态文件服务
app.mount("/static", StaticFiles(directory="static"), name="static")

# 挂载管理员路由
app.include_router(admin_router)


# ============================================================================
# 用户鉴权路由
# ============================================================================

@app.post("/auth/register", response_model=TokenResponse)
def register(data: UserRegister, db: Session = Depends(get_db)):
    """用户注册（同步 def：bcrypt 哈希在线程池执行，不阻塞事件循环）"""
    return register_user(data, db)


@app.post("/auth/login", response_model=TokenResponse)
def login(data: UserLogin, db: Session = Depends(get_db)):
    """用户登录（同步 def：bcrypt 校验在线程池执行，不阻塞事件循环）"""
    return login_user(data, db)


@app.get("/auth/me", response_model=UserInfo)
async def get_me(current_user: UserInfo = Depends(get_current_user)):
    """获取当前登录用户信息"""
    return current_user


# ============================================================================
# 账户管理路由（需要登录）
# ============================================================================

@app.get("/accounts", response_model=AccountListResponse)
async def get_accounts(
    page: int = Query(1, ge=1, description="页码，从1开始"),
    page_size: int = Query(10, ge=1, le=100, description="每页数量，范围1-100"),
    email_search: Optional[str] = Query(None, description="邮箱账号模糊搜索"),
    tag_include: Optional[str] = Query(None, description="包含指定标签的账户，多个标签用逗号分隔（任一匹配）"),
    tag_exclude: Optional[str] = Query(None, description="排除含有指定标签的账户，多个标签用逗号分隔"),
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """获取当前用户的邮箱账户列表，支持分页和搜索"""
    return await get_all_accounts(current_user.id, db, page, page_size, email_search, tag_include, tag_exclude)


@app.post("/accounts", response_model=AccountResponse)
async def register_account(
    credentials: AccountCredentials,
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """注册或更新邮箱账户"""
    try:
        # 验证凭证有效性
        await get_access_token(credentials)

        # 保存凭证
        await save_account_credentials(credentials.email, credentials, current_user.id, db)

        return AccountResponse(
            email_id=credentials.email,
            message="Account verified and saved successfully."
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error registering account: {e}")
        raise HTTPException(status_code=500, detail="Account registration failed")


@app.post("/accounts/test", response_model=AccountResponse)
async def test_account(
    credentials: AccountCredentials,
    current_user: UserInfo = Depends(get_current_user)
):
    """测试邮箱凭证有效性（仅验证 OAuth，不保存）"""
    await get_access_token(credentials, force_refresh=True)
    return AccountResponse(
        email_id=credentials.email,
        message="Credentials verified successfully."
    )


@app.put("/accounts/{email_id}/tags", response_model=AccountResponse)
async def update_account_tags_route(
    email_id: str,
    request: UpdateTagsRequest,
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """更新账户标签"""
    try:
        await update_account_tags(email_id, request.tags, current_user.id, db)
        return AccountResponse(
            email_id=email_id,
            message="Account tags updated successfully."
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error updating account tags: {e}")
        raise HTTPException(status_code=500, detail="Failed to update account tags")


@app.delete("/accounts/{email_id}", response_model=AccountResponse)
async def delete_account(
    email_id: str,
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """删除邮箱账户"""
    try:
        await delete_account_from_db(email_id, current_user.id, db)
        # 同步清理该账户的邮件缓存与 access_token 缓存
        clear_email_cache(email_id)
        from app.auth import invalidate_token_cache
        invalidate_token_cache(email_id)
        return AccountResponse(
            email_id=email_id,
            message="Account deleted successfully."
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting account: {e}")
        raise HTTPException(status_code=500, detail="Failed to delete account")


# ============================================================================
# 标签管理路由（需要登录）
# ============================================================================

@app.get("/tags/preset", response_model=PresetTagsResponse)
async def list_preset_tags(
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """获取预设标签列表"""
    return await get_preset_tags(current_user.id, db)


@app.put("/tags/preset", response_model=PresetTagsResponse)
async def update_preset_tags(
    request: PresetTagsRequest,
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """更新预设标签列表"""
    await save_preset_tags(request.tags, current_user.id, db)
    return PresetTagsResponse(tags=request.tags)


# ============================================================================
# 邮件路由（需要登录）
# ============================================================================

@app.get("/emails/{email_id}", response_model=EmailListResponse)
async def get_emails(
    email_id: str,
    folder: str = Query("all", regex="^(inbox|junk|all)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(100, ge=1, le=500),
    refresh: bool = Query(False, description="强制刷新缓存"),
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """获取邮件列表"""
    credentials = await get_account_credentials(email_id, current_user.id, db)
    return await list_emails(credentials, folder, page, page_size, refresh)


@app.get("/emails/{email_id}/dual-view")
async def get_dual_view_emails(
    email_id: str,
    inbox_page: int = Query(1, ge=1),
    junk_page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """获取双栏视图邮件（收件箱和垃圾箱）"""
    credentials = await get_account_credentials(email_id, current_user.id, db)

    # 真正并行获取收件箱和垃圾箱邮件
    import asyncio
    inbox_response, junk_response = await asyncio.gather(
        list_emails(credentials, "inbox", inbox_page, page_size),
        list_emails(credentials, "junk", junk_page, page_size),
    )

    return DualViewEmailResponse(
        email_id=email_id,
        inbox_emails=inbox_response.emails,
        junk_emails=junk_response.emails,
        inbox_total=inbox_response.total_emails,
        junk_total=junk_response.total_emails
    )


@app.post("/emails/{email_id}/read")
async def mark_email_read(
    email_id: str,
    body: dict,
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """标记邮件为已读"""
    message_id = body.get("message_id", "")
    if not message_id:
        raise HTTPException(status_code=400, detail="message_id 不能为空")

    # 检查是否已记录
    existing = db.query(ReadEmailDB).filter(
        ReadEmailDB.user_id == current_user.id,
        ReadEmailDB.email_account == email_id,
        ReadEmailDB.message_id == message_id
    ).first()
    if not existing:
        record = ReadEmailDB(
            user_id=current_user.id,
            email_account=email_id,
            message_id=message_id
        )
        db.add(record)
        db.commit()
    return {"status": "ok"}


@app.get("/emails/{email_id}/read-ids")
async def get_read_ids(
    email_id: str,
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """获取某邮箱账户下所有已读邮件的 message_id 列表"""
    records = db.query(ReadEmailDB.message_id).filter(
        ReadEmailDB.user_id == current_user.id,
        ReadEmailDB.email_account == email_id
    ).all()
    return {"read_ids": [r[0] for r in records]}


@app.get("/emails/{email_id}/{message_id}", response_model=EmailDetailsResponse)
async def get_email_detail(
    email_id: str,
    message_id: str,
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """获取邮件详细内容"""
    credentials = await get_account_credentials(email_id, current_user.id, db)
    return await get_email_details(credentials, message_id)


@app.get("/emails/{email_id}/{message_id}/attachments/{attachment_index}")
async def download_attachment(
    email_id: str,
    message_id: str,
    attachment_index: int,
    current_user: UserInfo = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """下载邮件附件"""
    credentials = await get_account_credentials(email_id, current_user.id, db)

    result = await download_email_attachment(credentials, message_id, attachment_index)
    if not result:
        raise HTTPException(status_code=404, detail="Attachment not found")

    filename, content_type, data = result

    from urllib.parse import quote
    encoded_name = quote(filename, safe='')
    disposition = f"attachment; filename*=UTF-8''{encoded_name}"

    return Response(
        content=data,
        media_type=content_type or 'application/octet-stream',
        headers={"Content-Disposition": disposition}
    )


# ============================================================================
# 缓存管理路由（需要登录）
# ============================================================================

@app.delete("/cache/{email_id}")
async def clear_cache(
    email_id: str,
    current_user: UserInfo = Depends(get_current_user)
):
    """清除指定邮箱的缓存"""
    clear_email_cache(email_id)
    return {"message": f"Cache cleared for {email_id}"}


@app.delete("/cache")
async def clear_all_cache(current_user: UserInfo = Depends(get_current_user)):
    """清除所有缓存"""
    clear_email_cache()
    return {"message": "All cache cleared"}


# ============================================================================
# 系统路由
# ============================================================================

@app.get("/")
async def root():
    """根路径 - 返回前端页面"""
    return FileResponse("static/index.html")


@app.get("/admin")
async def admin_page():
    """管理后台 - 返回管理页面"""
    return FileResponse("static/admin.html")


@app.get("/api")
async def api_status():
    """API状态检查"""
    return {
        "message": "Outlook邮件API服务正在运行",
        "version": "2.0.0",
        "endpoints": {
            "register": "POST /auth/register",
            "login": "POST /auth/login",
            "get_me": "GET /auth/me",
            "get_accounts": "GET /accounts",
            "register_account": "POST /accounts",
            "get_emails": "GET /emails/{email_id}?refresh=true",
            "get_email_detail": "GET /emails/{email_id}/{message_id}",
            "download_attachment": "GET /emails/{email_id}/{message_id}/attachments/{index}",
            "clear_cache": "DELETE /cache/{email_id}",
            "clear_all_cache": "DELETE /cache"
        }
    }
