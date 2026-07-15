"""
管理员后台路由模块

定义管理员后台的所有 API 端点
"""

import logging
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.admin_service import (
    admin_login,
    batch_import_accounts,
    check_admin_initialized,
    get_current_admin,
    get_system_stats,
    list_user_accounts,
    list_users,
    reset_user_password,
    setup_admin_password,
    toggle_user_status,
)
from app.database import get_db
from app.email_service import list_emails as fetch_emails
from app.email_service import get_email_details as fetch_email_detail
from app.models import (
    AdminDB,
    AdminLogin,
    AdminResetPassword,
    AdminSetupPassword,
    BatchAccountImport,
    EmailAccountDB,
)

logger = logging.getLogger(__name__)

admin_router = APIRouter(prefix="/admin/api", tags=["管理员后台"])


# ============================================================================
# 管理员认证路由
# ============================================================================

@admin_router.get("/status")
def admin_status(db: Session = Depends(get_db)):
    """检查管理员是否已初始化"""
    initialized = check_admin_initialized(db)
    return {"initialized": initialized}


@admin_router.post("/setup")
def admin_setup(data: AdminSetupPassword, db: Session = Depends(get_db)):
    """首次设置管理员密码"""
    return setup_admin_password(data.password, db)


@admin_router.post("/login")
def admin_login_route(data: AdminLogin, db: Session = Depends(get_db)):
    """管理员登录"""
    return admin_login(data.username, data.password, db)


# ============================================================================
# 用户管理路由（需要管理员认证）
# ============================================================================

@admin_router.get("/users")
def get_users(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    search: Optional[str] = Query(None),
    admin: AdminDB = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """获取用户列表"""
    return list_users(page, page_size, search or "", db)


@admin_router.put("/users/{user_id}/toggle")
def toggle_user(
    user_id: int,
    admin: AdminDB = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """切换用户启用/停用状态"""
    return toggle_user_status(user_id, db)


@admin_router.put("/users/{user_id}/reset-password")
def reset_password(
    user_id: int,
    data: AdminResetPassword,
    admin: AdminDB = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """重置用户密码"""
    return reset_user_password(user_id, data.new_password, db)


# ============================================================================
# 邮箱管理路由（需要管理员认证）
# ============================================================================

@admin_router.get("/users/{user_id}/accounts")
def get_user_accounts(
    user_id: int,
    admin: AdminDB = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """获取某用户的所有邮箱账户"""
    return list_user_accounts(user_id, db)


@admin_router.post("/users/{user_id}/accounts/batch")
def batch_import(
    user_id: int,
    data: BatchAccountImport,
    admin: AdminDB = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """批量为用户导入邮箱账户"""
    return batch_import_accounts(user_id, data.accounts, db)


@admin_router.get("/users/{user_id}/accounts/{email_id}/emails")
async def get_user_emails(
    user_id: int,
    email_id: str,
    folder: str = Query("all", regex="^(inbox|junk|all)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    admin: AdminDB = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """查看用户的邮件列表"""
    # 验证邮箱属于该用户
    account = db.query(EmailAccountDB).filter(
        EmailAccountDB.user_id == user_id,
        EmailAccountDB.email == email_id
    ).first()
    if not account:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="邮箱账户不存在")

    from app.models import AccountCredentials
    credentials = AccountCredentials(
        email=account.email,
        refresh_token=account.refresh_token,
        client_id=account.client_id
    )
    return await fetch_emails(credentials, folder, page, page_size)


@admin_router.get("/users/{user_id}/accounts/{email_id}/emails/{message_id}")
async def get_user_email_detail(
    user_id: int,
    email_id: str,
    message_id: str,
    admin: AdminDB = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """查看用户的邮件详情"""
    account = db.query(EmailAccountDB).filter(
        EmailAccountDB.user_id == user_id,
        EmailAccountDB.email == email_id
    ).first()
    if not account:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="邮箱账户不存在")

    from app.models import AccountCredentials
    credentials = AccountCredentials(
        email=account.email,
        refresh_token=account.refresh_token,
        client_id=account.client_id
    )
    return await fetch_email_detail(credentials, message_id)


# ============================================================================
# 系统统计路由（需要管理员认证）
# ============================================================================

@admin_router.get("/stats")
def system_stats(
    admin: AdminDB = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """获取系统统计数据"""
    return get_system_stats(db)
