"""
数据库连接模块

提供 SQLAlchemy 数据库连接、会话管理和数据库初始化功能
"""

import logging

from sqlalchemy import create_engine, text
from sqlalchemy.orm import declarative_base, sessionmaker

from app.config import DATABASE_URL

logger = logging.getLogger(__name__)

# 创建数据库引擎
engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    pool_recycle=3600,
    echo=False
)

# 创建会话工厂
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# ORM 基类
Base = declarative_base()


def get_db():
    """FastAPI 依赖注入：获取数据库会话"""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _ensure_database_exists():
    """确保 OutlookManager 数据库存在，若不存在则自动创建"""
    # 连接不指定数据库的基础 URL
    base_url = DATABASE_URL.set(database="")
    base_engine = create_engine(base_url, echo=False)
    try:
        with base_engine.connect() as conn:
            conn.execute(text(
                "CREATE DATABASE IF NOT EXISTS `OutlookManager` "
                "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
            ))
            conn.commit()
        logger.info("数据库 OutlookManager 已就绪")
    except Exception as e:
        logger.error(f"创建数据库失败：{e}")
        raise
    finally:
        base_engine.dispose()


def init_db():
    """初始化数据库：自动创建数据库和所有表"""
    # 先确保数据库存在
    _ensure_database_exists()

    # 导入所有模型，确保建表时能找到
    from app.models import UserDB, EmailAccountDB, PresetTagDB, AdminDB  # noqa: F401
    Base.metadata.create_all(bind=engine)
    logger.info("数据库表初始化完成")
