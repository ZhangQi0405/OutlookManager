"""
缓存管理模块

管理邮件列表缓存
提供缓存的创建、获取、清除功能
"""

import logging
import time

from app.config import CACHE_EXPIRE_TIME, MAX_CACHE_ENTRIES

logger = logging.getLogger(__name__)

# ============================================================================
# 全局缓存
# ============================================================================

email_cache = {}  # 邮件列表缓存
email_count_cache = {}  # 邮件总数缓存，用于检测新邮件


def get_cache_key(email: str, folder: str, page: int, page_size: int) -> str:
    """
    生成缓存键

    Args:
        email: 邮箱地址
        folder: 文件夹名称
        page: 页码
        page_size: 每页大小

    Returns:
        str: 缓存键
    """
    return f"{email}:{folder}:{page}:{page_size}"


def get_cached_emails(cache_key: str, force_refresh: bool = False):
    """
    获取缓存的邮件列表

    Args:
        cache_key: 缓存键
        force_refresh: 是否强制刷新缓存

    Returns:
        缓存的数据或None
    """
    if force_refresh:
        if cache_key in email_cache:
            del email_cache[cache_key]
        return None

    if cache_key in email_cache:
        cache_entry = email_cache[cache_key]
        if time.time() - cache_entry['timestamp'] < CACHE_EXPIRE_TIME:
            logger.debug(f"Cache hit for key: {cache_key}")
            return cache_entry['data']
        else:
            del email_cache[cache_key]
            logger.debug(f"Cache expired for key: {cache_key}")

    return None


def set_cached_emails(cache_key: str, data):
    """
    设置邮件列表缓存（带容量上限，防止内存无限增长）

    Args:
        cache_key: 缓存键
        data: 要缓存的数据
    """
    if len(email_cache) >= MAX_CACHE_ENTRIES:
        now = time.time()
        expired = [k for k, v in email_cache.items()
                   if now - v['timestamp'] >= CACHE_EXPIRE_TIME]
        for k in expired:
            del email_cache[k]
        while len(email_cache) >= MAX_CACHE_ENTRIES:
            oldest_key = min(email_cache, key=lambda k: email_cache[k]['timestamp'])
            del email_cache[oldest_key]

    email_cache[cache_key] = {
        'data': data,
        'timestamp': time.time()
    }
    logger.debug(f"Cache set for key: {cache_key}")


def clear_email_cache(email: str = None):
    """
    清除邮件缓存

    Args:
        email: 指定邮箱地址，如果为None则清除所有缓存
    """
    global email_cache, email_count_cache

    if email:
        keys_to_remove = [key for key in email_cache if key.startswith(f"{email}:")]
        for key in keys_to_remove:
            del email_cache[key]

        if email in email_count_cache:
            del email_count_cache[email]

        logger.info(f"Cleared {len(keys_to_remove)} cache entries for {email}")
    else:
        cache_count = len(email_cache)
        email_cache = {}
        email_count_cache = {}
        logger.info(f"Cleared all {cache_count} cache entries")