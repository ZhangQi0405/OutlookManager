"""
账户凭证管理模块（MySQL 版本）

负责邮箱账户的增删改查操作，所有数据按用户隔离存储在 MySQL 数据库
"""

import logging
from typing import Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import (
    AccountCredentials,
    AccountInfo,
    AccountListResponse,
    EmailAccountDB,
    PresetTagDB,
    PresetTagsResponse,
)

logger = logging.getLogger(__name__)


async def get_account_credentials(email_id: str, user_id: int, db: Session) -> AccountCredentials:
    """
    从数据库获取指定邮箱的账户凭证（仅限当前用户）

    Args:
        email_id: 邮箱地址
        user_id: 当前登录用户 ID
        db: 数据库会话

    Returns:
        AccountCredentials: 账户凭证对象

    Raises:
        HTTPException 404: 账户不存在
    """
    account = db.query(EmailAccountDB).filter(
        EmailAccountDB.email == email_id,
        EmailAccountDB.user_id == user_id
    ).first()

    if not account:
        raise HTTPException(status_code=404, detail=f"账户 {email_id} 不存在")

    if not account.refresh_token or not account.client_id:
        raise HTTPException(status_code=500, detail="账户配置不完整")

    return AccountCredentials(
        email=account.email,
        refresh_token=account.refresh_token,
        client_id=account.client_id,
        tags=account.get_tags()
    )


async def save_account_credentials(email_id: str, credentials: AccountCredentials, user_id: int, db: Session) -> None:
    """保存或更新账户凭证到数据库"""
    try:
        account = db.query(EmailAccountDB).filter(
            EmailAccountDB.email == email_id,
            EmailAccountDB.user_id == user_id
        ).first()

        tags_list = credentials.tags if hasattr(credentials, 'tags') and credentials.tags else []

        if account:
            # 更新现有账户（凭证变更后使旧 access_token 缓存失效）
            account.refresh_token = credentials.refresh_token
            account.client_id = credentials.client_id
            account.set_tags(tags_list)
            from app.auth import invalidate_token_cache
            invalidate_token_cache(email_id)
        else:
            # 新增账户
            account = EmailAccountDB(
                user_id=user_id,
                email=email_id,
                refresh_token=credentials.refresh_token,
                client_id=credentials.client_id,
                status="active"
            )
            account.set_tags(tags_list)
            db.add(account)

        db.commit()
        logger.info(f"账户凭证已保存：{email_id} (user_id={user_id})")
    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        logger.error(f"保存账户凭证失败：{e}")
        raise HTTPException(status_code=500, detail="保存账户失败")


async def get_all_accounts(
    user_id: int,
    db: Session,
    page: int = 1,
    page_size: int = 10,
    email_search: Optional[str] = None,
    tag_include: Optional[str] = None,
    tag_exclude: Optional[str] = None
) -> AccountListResponse:
    """获取当前用户的所有邮箱账户列表，支持分页和搜索

    性能优化：无标签过滤时直接在 SQL 层 count + 分页，
    避免全表加载；有标签过滤时才回退到内存过滤（标签为 JSON 文本存储）。
    """
    try:
        query = db.query(EmailAccountDB).filter(EmailAccountDB.user_id == user_id)

        # 邮箱模糊搜索（SQL 层过滤）
        if email_search:
            query = query.filter(EmailAccountDB.email.contains(email_search))

        query = query.order_by(EmailAccountDB.id)

        if not tag_include and not tag_exclude:
            # 快路径：无标签过滤，SQL 分页
            total_accounts = query.count()
            total_pages = (total_accounts + page_size - 1) // page_size if total_accounts > 0 else 0
            rows = query.offset((page - 1) * page_size).limit(page_size).all()
            paginated_accounts = [
                AccountInfo(
                    email_id=acc.email,
                    client_id=acc.client_id,
                    status=acc.status or "active",
                    tags=acc.get_tags()
                ) for acc in rows
            ]
        else:
            # 标签过滤路径：标签存储为 JSON 文本，需在内存中匹配
            include_tags = [t.strip().lower() for t in (tag_include or '').split(',') if t.strip()]
            exclude_tags = [t.strip().lower() for t in (tag_exclude or '').split(',') if t.strip()]

            all_accounts = []
            for acc in query.all():
                tags = acc.get_tags()

                # 标签包含过滤（任一匹配，子串匹配保持原有行为）
                if include_tags and not any(
                    any(inc_tag in tag.lower() for tag in tags)
                    for inc_tag in include_tags
                ):
                    continue

                # 标签排除过滤
                if exclude_tags and any(
                    any(ex_tag in tag.lower() for tag in tags)
                    for ex_tag in exclude_tags
                ):
                    continue

                all_accounts.append(AccountInfo(
                    email_id=acc.email,
                    client_id=acc.client_id,
                    status=acc.status or "active",
                    tags=tags
                ))

            total_accounts = len(all_accounts)
            total_pages = (total_accounts + page_size - 1) // page_size if total_accounts > 0 else 0
            start_index = (page - 1) * page_size
            paginated_accounts = all_accounts[start_index:start_index + page_size]

        return AccountListResponse(
            total_accounts=total_accounts,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
            accounts=paginated_accounts
        )

    except Exception as e:
        logger.error(f"获取账户列表失败：{e}")
        raise HTTPException(status_code=500, detail="获取账户列表失败")


async def delete_account_from_db(email_id: str, user_id: int, db: Session) -> None:
    """从数据库删除指定邮箱账户"""
    account = db.query(EmailAccountDB).filter(
        EmailAccountDB.email == email_id,
        EmailAccountDB.user_id == user_id
    ).first()

    if not account:
        raise HTTPException(status_code=404, detail="账户不存在")

    db.delete(account)
    db.commit()
    logger.info(f"账户已删除：{email_id} (user_id={user_id})")


async def get_preset_tags(user_id: int, db: Session) -> PresetTagsResponse:
    """获取当前用户的预设标签列表"""
    try:
        preset = db.query(PresetTagDB).filter(PresetTagDB.user_id == user_id).first()
        tags = preset.get_tags() if preset else []
        return PresetTagsResponse(tags=tags)
    except Exception as e:
        logger.error(f"获取预设标签失败：{e}")
        return PresetTagsResponse(tags=[])


async def save_preset_tags(tags: list, user_id: int, db: Session) -> None:
    """保存当前用户的预设标签列表"""
    try:
        preset = db.query(PresetTagDB).filter(PresetTagDB.user_id == user_id).first()
        if preset:
            preset.set_tags(tags)
        else:
            preset = PresetTagDB(user_id=user_id)
            preset.set_tags(tags)
            db.add(preset)
        db.commit()
        logger.info(f"预设标签已保存：{tags} (user_id={user_id})")
    except Exception as e:
        db.rollback()
        logger.error(f"保存预设标签失败：{e}")
        raise HTTPException(status_code=500, detail="保存预设标签失败")


async def update_account_tags(email_id: str, tags: list, user_id: int, db: Session) -> None:
    """更新账户标签"""
    account = db.query(EmailAccountDB).filter(
        EmailAccountDB.email == email_id,
        EmailAccountDB.user_id == user_id
    ).first()

    if not account:
        raise HTTPException(status_code=404, detail="账户不存在")

    account.set_tags(tags)
    db.commit()
    logger.info(f"账户标签已更新：{email_id} -> {tags}")
