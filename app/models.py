"""
数据模型模块

定义系统中所有的数据结构，包括 SQLAlchemy ORM 模型和 Pydantic 请求/响应模型
"""

import json
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship

from app.database import Base


# ============================================================================
# SQLAlchemy ORM 模型（数据表定义）
# ============================================================================

class UserDB(Base):
    """users 表 - 用户信息"""
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=datetime.now)

    accounts = relationship("EmailAccountDB", back_populates="owner", cascade="all, delete-orphan")
    preset_tags = relationship("PresetTagDB", back_populates="owner", uselist=False, cascade="all, delete-orphan")


class EmailAccountDB(Base):
    """email_accounts 表 - 邮箱账户（绑定用户）"""
    __tablename__ = "email_accounts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    email = Column(String(255), nullable=False, index=True)
    refresh_token = Column(Text, nullable=False)
    client_id = Column(String(255), nullable=False)
    tags = Column(Text, default="[]")  # JSON 存储为字符串
    status = Column(String(20), default="active")
    created_at = Column(DateTime, default=datetime.now)

    owner = relationship("UserDB", back_populates="accounts")

    def get_tags(self) -> list:
        try:
            return json.loads(self.tags or "[]")
        except Exception:
            return []

    def set_tags(self, tags: list):
        self.tags = json.dumps(tags, ensure_ascii=False)


class PresetTagDB(Base):
    """preset_tags 表 - 预设标签（绑定用户）"""
    __tablename__ = "preset_tags"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    tags = Column(Text, default="[]")  # JSON 存储为字符串

    owner = relationship("UserDB", back_populates="preset_tags")

    def get_tags(self) -> list:
        try:
            return json.loads(self.tags or "[]")
        except Exception:
            return []

    def set_tags(self, tags: list):
        self.tags = json.dumps(tags, ensure_ascii=False)



class AdminDB(Base):
    """admins 表 - 管理员信息"""
    __tablename__ = "admins"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=True)
    is_initialized = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=datetime.now)


class ReadEmailDB(Base):
    """read_emails 表 - 记录用户已读邮件"""
    __tablename__ = "read_emails"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    email_account = Column(String(255), nullable=False, index=True)
    message_id = Column(String(512), nullable=False)
    read_at = Column(DateTime, default=datetime.now)


# ============================================================================
# 数据模型 (Pydantic Models)
# ============================================================================

class AccountCredentials(BaseModel):
    """账户凭证模型"""
    email: EmailStr
    refresh_token: str
    client_id: str
    tags: Optional[List[str]] = Field(default=[])


class EmailItem(BaseModel):
    """邮件项目模型"""
    message_id: str
    folder: str
    subject: str
    from_email: str
    date: str
    is_read: bool = False
    has_attachments: bool = False
    sender_initial: str = "?"


class EmailListResponse(BaseModel):
    """邮件列表响应模型"""
    email_id: str
    folder_view: str
    page: int
    page_size: int
    total_emails: int
    emails: List[EmailItem]


class DualViewEmailResponse(BaseModel):
    """双栏视图邮件响应模型"""
    email_id: str
    inbox_emails: List[EmailItem]
    junk_emails: List[EmailItem]
    inbox_total: int
    junk_total: int


class AttachmentInfo(BaseModel):
    """附件信息模型"""
    index: int
    filename: str
    content_type: str
    size: int  # bytes


class EmailDetailsResponse(BaseModel):
    """邮件详情响应模型"""
    message_id: str
    subject: str
    from_email: str
    to_email: str
    date: str
    body_plain: Optional[str] = None
    body_html: Optional[str] = None
    attachments: Optional[List[AttachmentInfo]] = Field(default=[])


class AccountResponse(BaseModel):
    """账户操作响应模型"""
    email_id: str
    message: str


class AccountInfo(BaseModel):
    """账户信息模型"""
    email_id: str
    client_id: str
    status: str = "active"
    tags: List[str] = []


class AccountListResponse(BaseModel):
    """账户列表响应模型"""
    total_accounts: int
    page: int
    page_size: int
    total_pages: int
    accounts: List[AccountInfo]


class UpdateTagsRequest(BaseModel):
    """更新标签请求模型"""
    tags: List[str]


class PresetTagsRequest(BaseModel):
    """预设标签请求模型"""
    tags: List[str]


class PresetTagsResponse(BaseModel):
    """预设标签响应模型"""
    tags: List[str]


# ============================================================================
# 用户登录/注册 Pydantic 模型
# ============================================================================

class UserRegister(BaseModel):
    """用户注册请求模型"""
    username: str = Field(min_length=3, max_length=50)
    password: str = Field(min_length=6)


class UserLogin(BaseModel):
    """用户登录请求模型"""
    username: str
    password: str


class TokenResponse(BaseModel):
    """JWT Token 响应模型"""
    access_token: str
    token_type: str = "bearer"
    username: str


class UserInfo(BaseModel):
    """当前登录用户信息"""
    id: int
    username: str


# ============================================================================
# 管理员后台 Pydantic 模型
# ============================================================================

class AdminLogin(BaseModel):
    """管理员登录请求模型"""
    username: str
    password: str


class AdminSetupPassword(BaseModel):
    """管理员首次设置密码请求模型"""
    password: str = Field(min_length=6)


class AdminResetPassword(BaseModel):
    """管理员重置用户密码请求模型"""
    new_password: str = Field(min_length=6)


class BatchAccountImport(BaseModel):
    """批量导入邮箱账户模型"""
    accounts: str  # 文本格式: 邮箱----密码----客户端ID----刷新令牌
