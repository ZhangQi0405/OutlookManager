"""
用户鉴权服务模块

提供用户注册、登录、JWT Token 生成与验证功能
"""

import logging
from datetime import datetime, timedelta, timezone

import bcrypt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from sqlalchemy.orm import Session

from app.config import ACCESS_TOKEN_EXPIRE_HOURS, JWT_ALGORITHM, JWT_SECRET_KEY
from app.database import get_db
from app.models import UserDB, UserInfo, UserRegister, UserLogin, TokenResponse

logger = logging.getLogger(__name__)

# Bearer Token 安全方案
security = HTTPBearer()


def hash_password(password: str) -> str:
    """对密码进行 bcrypt 哈希"""
    return bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """验证密码是否匹配"""
    try:
        return bcrypt.checkpw(plain_password.encode('utf-8'), hashed_password.encode('utf-8'))
    except Exception:
        return False


def create_jwt_token(user_id: int, username: str) -> str:
    """生成 JWT Access Token"""
    expire = datetime.now(timezone.utc) + timedelta(hours=ACCESS_TOKEN_EXPIRE_HOURS)
    payload = {
        "sub": str(user_id),
        "username": username,
        "exp": expire
    }
    return jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM)


def register_user(data: UserRegister, db: Session) -> TokenResponse:
    """
    用户注册

    Args:
        data: 注册请求数据（用户名、密码）
        db: 数据库会话

    Returns:
        TokenResponse: JWT Token 响应

    Raises:
        HTTPException 409: 用户名已存在
    """
    # 检查用户名是否已存在
    existing = db.query(UserDB).filter(UserDB.username == data.username).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="用户名已存在"
        )

    # 创建新用户
    user = UserDB(
        username=data.username,
        hashed_password=hash_password(data.password)
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    logger.info(f"新用户注册：{data.username} (id={user.id})")

    token = create_jwt_token(user.id, user.username)
    return TokenResponse(access_token=token, username=user.username)


def login_user(data: UserLogin, db: Session) -> TokenResponse:
    """
    用户登录

    Args:
        data: 登录请求数据（用户名、密码）
        db: 数据库会话

    Returns:
        TokenResponse: JWT Token 响应

    Raises:
        HTTPException 401: 用户名或密码错误
    """
    user = db.query(UserDB).filter(UserDB.username == data.username).first()
    if not user or not verify_password(data.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="用户名或密码错误"
        )

    # 检查账户是否被停用（is False 避免 NULL 误判）
    if user.is_active is False:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="账户已被停用，请联系管理员"
        )

    logger.info(f"用户登录：{data.username} (id={user.id})")

    token = create_jwt_token(user.id, user.username)
    return TokenResponse(access_token=token, username=user.username)


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db)
) -> UserInfo:
    """
    FastAPI 依赖注入：从 JWT Token 解析当前登录用户

    Raises:
        HTTPException 401: Token 无效或已过期
    """
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="登录已过期，请重新登录",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(
            credentials.credentials,
            JWT_SECRET_KEY,
            algorithms=[JWT_ALGORITHM]
        )
        user_id: str = payload.get("sub")
        username: str = payload.get("username")
        if user_id is None or username is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    # 验证用户仍然存在
    user = db.query(UserDB).filter(UserDB.id == int(user_id)).first()
    if user is None:
        raise credentials_exception

    # 检查账户是否被停用
    if user.is_active is False:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="账户已被停用，请联系管理员"
        )

    return UserInfo(id=user.id, username=user.username)
