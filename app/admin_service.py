"""
管理员后台服务模块

提供管理员认证、用户管理、邮箱管理、系统统计等功能
"""

import logging
import math
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth_service import hash_password, verify_password
from app.config import JWT_ALGORITHM, JWT_SECRET_KEY
from app.database import get_db
from app.models import AdminDB, EmailAccountDB, UserDB

logger = logging.getLogger(__name__)

# 管理员 Bearer Token
admin_security = HTTPBearer()


# ============================================================================
# 管理员初始化与认证
# ============================================================================

def ensure_admin_exists(db: Session):
    """确保 admin 用户记录存在，若不存在则自动创建（未初始化状态）"""
    admin = db.query(AdminDB).filter(AdminDB.username == "admin").first()
    if not admin:
        admin = AdminDB(username="admin", is_initialized=False)
        db.add(admin)
        db.commit()
        logger.info("管理员账户已创建（待初始化）")
    return admin


def check_admin_initialized(db: Session) -> bool:
    """检查管理员是否已设置密码"""
    admin = db.query(AdminDB).filter(AdminDB.username == "admin").first()
    return admin is not None and admin.is_initialized


def setup_admin_password(password: str, db: Session) -> dict:
    """
    首次设置管理员密码

    Raises:
        HTTPException 400: 管理员已初始化
    """
    admin = db.query(AdminDB).filter(AdminDB.username == "admin").first()
    if not admin:
        raise HTTPException(status_code=500, detail="管理员记录不存在")

    if admin.is_initialized:
        raise HTTPException(status_code=400, detail="管理员密码已设置，请直接登录")

    admin.hashed_password = hash_password(password)
    admin.is_initialized = True
    db.commit()

    logger.info("管理员密码初始化完成")

    token = create_admin_jwt_token(admin.id, admin.username)
    return {"access_token": token, "token_type": "bearer", "username": admin.username}


def create_admin_jwt_token(admin_id: int, username: str) -> str:
    """生成管理员 JWT Token（带 role=admin 标识）"""
    expire = datetime.now(timezone.utc) + timedelta(hours=24)
    payload = {
        "sub": str(admin_id),
        "username": username,
        "role": "admin",
        "exp": expire
    }
    return jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM)


def admin_login(username: str, password: str, db: Session) -> dict:
    """
    管理员登录

    Raises:
        HTTPException 401: 用户名或密码错误
        HTTPException 400: 管理员未初始化
    """
    admin = db.query(AdminDB).filter(AdminDB.username == username).first()
    if not admin:
        raise HTTPException(status_code=401, detail="用户名或密码错误")

    if not admin.is_initialized:
        raise HTTPException(status_code=400, detail="管理员尚未初始化，请先设置密码")

    if not verify_password(password, admin.hashed_password):
        raise HTTPException(status_code=401, detail="用户名或密码错误")

    logger.info(f"管理员登录：{username}")
    token = create_admin_jwt_token(admin.id, admin.username)
    return {"access_token": token, "token_type": "bearer", "username": admin.username}


def get_current_admin(
    credentials: HTTPAuthorizationCredentials = Depends(admin_security),
    db: Session = Depends(get_db)
) -> AdminDB:
    """依赖注入：验证管理员 Token"""
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="管理员登录已过期，请重新登录",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(
            credentials.credentials,
            JWT_SECRET_KEY,
            algorithms=[JWT_ALGORITHM]
        )
        admin_id: str = payload.get("sub")
        role: str = payload.get("role")
        if admin_id is None or role != "admin":
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    admin = db.query(AdminDB).filter(AdminDB.id == int(admin_id)).first()
    if admin is None:
        raise credentials_exception
    return admin


# ============================================================================
# 用户管理
# ============================================================================

def list_users(
    page: int, page_size: int, search: str, db: Session
) -> dict:
    """分页查询用户列表（邮箱数一次聚合查询，避免 N+1）"""
    query = db.query(UserDB)
    if search:
        query = query.filter(UserDB.username.contains(search))

    total = query.count()
    total_pages = max(1, math.ceil(total / page_size))
    users = query.order_by(UserDB.id.desc()).offset((page - 1) * page_size).limit(page_size).all()

    # 一次查询聚合本页所有用户的邮箱数
    user_ids = [u.id for u in users]
    count_map = {}
    if user_ids:
        rows = (
            db.query(EmailAccountDB.user_id, func.count(EmailAccountDB.id))
            .filter(EmailAccountDB.user_id.in_(user_ids))
            .group_by(EmailAccountDB.user_id)
            .all()
        )
        count_map = {uid: cnt for uid, cnt in rows}

    user_list = []
    for u in users:
        user_list.append({
            "id": u.id,
            "username": u.username,
            "is_active": u.is_active,
            "account_count": count_map.get(u.id, 0),
            "created_at": u.created_at.strftime("%Y-%m-%d %H:%M") if u.created_at else "-"
        })

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
        "users": user_list
    }


def toggle_user_status(user_id: int, db: Session) -> dict:
    """切换用户启用/停用状态"""
    user = db.query(UserDB).filter(UserDB.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")

    user.is_active = not user.is_active
    db.commit()
    status_text = "已启用" if user.is_active else "已停用"
    logger.info(f"用户 {user.username} {status_text}")
    return {"message": f"用户 {user.username} {status_text}", "is_active": user.is_active}


def reset_user_password(user_id: int, new_password: str, db: Session) -> dict:
    """重置用户密码"""
    user = db.query(UserDB).filter(UserDB.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")

    user.hashed_password = hash_password(new_password)
    db.commit()
    logger.info(f"已重置用户 {user.username} 的密码")
    return {"message": f"用户 {user.username} 的密码已重置"}


# ============================================================================
# 邮箱管理
# ============================================================================

def list_user_accounts(user_id: int, db: Session) -> dict:
    """获取某用户的所有邮箱账户"""
    user = db.query(UserDB).filter(UserDB.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")

    accounts = db.query(EmailAccountDB).filter(EmailAccountDB.user_id == user_id).all()
    account_list = []
    for acc in accounts:
        account_list.append({
            "id": acc.id,
            "email": acc.email,
            "client_id": acc.client_id,
            "status": acc.status,
            "tags": acc.get_tags(),
            "created_at": acc.created_at.strftime("%Y-%m-%d %H:%M") if acc.created_at else "-"
        })

    return {
        "user_id": user_id,
        "username": user.username,
        "accounts": account_list
    }


def batch_import_accounts(user_id: int, accounts_text: str, db: Session) -> dict:
    """批量为用户导入邮箱账户"""
    user = db.query(UserDB).filter(UserDB.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="用户不存在")

    lines = [l.strip() for l in accounts_text.strip().split('\n') if l.strip()]
    results = {"success": 0, "failed": 0, "errors": []}

    for i, line in enumerate(lines, 1):
        parts = line.split('----')
        if len(parts) < 4:
            results["failed"] += 1
            results["errors"].append(f"第{i}行格式错误：字段不足4个")
            continue

        email, _password, client_id, refresh_token = parts[0].strip(), parts[1].strip(), parts[2].strip(), parts[3].strip()

        # 检查是否已存在
        existing = db.query(EmailAccountDB).filter(
            EmailAccountDB.user_id == user_id,
            EmailAccountDB.email == email
        ).first()
        if existing:
            existing.refresh_token = refresh_token
            existing.client_id = client_id
            results["success"] += 1
            continue

        account = EmailAccountDB(
            user_id=user_id,
            email=email,
            refresh_token=refresh_token,
            client_id=client_id,
            status="active"
        )
        db.add(account)
        results["success"] += 1

    db.commit()
    logger.info(f"为用户 {user.username} 批量导入了 {results['success']} 个邮箱账户")
    return results


# ============================================================================
# 系统统计
# ============================================================================

def get_system_stats(db: Session) -> dict:
    """获取系统概览统计数据"""
    total_users = db.query(UserDB).count()
    active_users = db.query(UserDB).filter(UserDB.is_active == True).count()
    disabled_users = total_users - active_users
    total_accounts = db.query(EmailAccountDB).count()
    active_accounts = db.query(EmailAccountDB).filter(EmailAccountDB.status == "active").count()

    return {
        "total_users": total_users,
        "active_users": active_users,
        "disabled_users": disabled_users,
        "total_accounts": total_accounts,
        "active_accounts": active_accounts
    }
