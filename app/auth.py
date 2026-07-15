"""
OAuth2令牌管理模块

负责使用 refresh_token 获取 access_token

性能优化：access_token 进程内缓存（微软令牌通常 1 小时有效），
避免每次列邮件都向微软发起 OAuth 请求（可节省 1~2 秒/次）。
"""

import asyncio
import logging
import time

import httpx
from fastapi import HTTPException

from app.config import OAUTH_SCOPE, TOKEN_CACHE_SAFETY_MARGIN, TOKEN_URL
from app.models import AccountCredentials

logger = logging.getLogger(__name__)

# access_token 缓存: {cache_key: (access_token, expires_at_timestamp)}
_token_cache: dict = {}
# 每个账户一把锁，防止并发请求时重复刷新令牌
_token_locks: dict = {}
_locks_guard = asyncio.Lock()


def _cache_key(credentials: AccountCredentials) -> str:
    """缓存键包含 refresh_token 前缀，凭证更换后自动失效"""
    return f"{credentials.email}:{credentials.client_id}:{credentials.refresh_token[:24]}"


def invalidate_token_cache(email: str = None):
    """使指定邮箱（或全部）的 access_token 缓存失效"""
    if email is None:
        _token_cache.clear()
        return
    for key in [k for k in _token_cache if k.startswith(f"{email}:")]:
        _token_cache.pop(key, None)


async def _request_access_token(credentials: AccountCredentials) -> tuple:
    """向微软 OAuth 端点请求新的 access_token，返回 (token, expires_in)"""
    token_request_data = {
        'client_id': credentials.client_id,
        'grant_type': 'refresh_token',
        'refresh_token': credentials.refresh_token,
        'scope': OAUTH_SCOPE
    }

    try:
        # trust_env=False：避免环境 SOCKS/HTTP 代理导致 httpx 初始化失败
        async with httpx.AsyncClient(timeout=30.0, trust_env=False) as client:
            response = await client.post(TOKEN_URL, data=token_request_data)
            response.raise_for_status()

            token_data = response.json()
            access_token = token_data.get('access_token')
            expires_in = int(token_data.get('expires_in', 3600) or 3600)

            if not access_token:
                logger.error(f"No access token in response for {credentials.email}")
                raise HTTPException(
                    status_code=400,
                    detail="获取 access_token 失败：响应为空"
                )

            logger.info(f"Successfully obtained access token for {credentials.email}")
            return access_token, expires_in

    except httpx.HTTPStatusError as e:
        logger.error(f"HTTP {e.response.status_code} error getting access token for {credentials.email}: {e}")
        if e.response.status_code == 400:
            raise HTTPException(status_code=400, detail="refresh_token 已失效，请重新授权该邮箱")
        else:
            raise HTTPException(status_code=400, detail="邮箱 OAuth 认证失败，请检查凭证")
    except httpx.RequestError as e:
        logger.error(f"Request error getting access token for {credentials.email}: {e}")
        raise HTTPException(status_code=500, detail="连接 Microsoft 登录服务失败")
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Unexpected error getting access token for {credentials.email}: {e}")
        raise HTTPException(status_code=500, detail="Token 获取失败")


async def get_access_token(credentials: AccountCredentials, force_refresh: bool = False) -> str:
    """
    获取 access_token（带进程内缓存）

    Args:
        credentials: 账户凭证信息
        force_refresh: 跳过缓存强制刷新

    Returns:
        str: OAuth2访问令牌

    Raises:
        HTTPException: 令牌获取失败
    """
    key = _cache_key(credentials)

    # 快路径：缓存命中且未过期
    if not force_refresh:
        cached = _token_cache.get(key)
        if cached and cached[1] > time.time():
            return cached[0]

    # 获取该账户的专属锁（避免并发重复刷新）
    async with _locks_guard:
        lock = _token_locks.setdefault(key, asyncio.Lock())

    async with lock:
        # 双重检查：等锁期间可能已被其他协程刷新
        if not force_refresh:
            cached = _token_cache.get(key)
            if cached and cached[1] > time.time():
                return cached[0]

        access_token, expires_in = await _request_access_token(credentials)

        # 提前 TOKEN_CACHE_SAFETY_MARGIN 秒过期，避免使用临期令牌
        expires_at = time.time() + max(60, expires_in - TOKEN_CACHE_SAFETY_MARGIN)
        _token_cache[key] = (access_token, expires_at)

        # 缓存清理：防止长期运行内存增长
        if len(_token_cache) > 1000:
            now = time.time()
            for stale in [k for k, v in _token_cache.items() if v[1] <= now]:
                _token_cache.pop(stale, None)

        return access_token
