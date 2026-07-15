"""
配置常量模块

集中管理应用所有配置项，包括文件路径、OAuth2、Graph API、缓存和日志配置
"""

import logging
import os

from dotenv import load_dotenv
from sqlalchemy.engine import URL

load_dotenv()

# ============================================================================
# 数据库配置
# ============================================================================
DATABASE_URL = URL.create(
    os.getenv("DATABASE_DRIVER", "mysql+pymysql"),
    username=os.getenv("DATABASE_USERNAME", "OutlookManager"),
    password=os.getenv("DATABASE_PASSWORD", ""),
    host=os.getenv("DATABASE_HOST", "localhost"),
    port=int(os.getenv("DATABASE_PORT", "3306")),
    database=os.getenv("DATABASE_NAME", "OutlookManager"),
    query={"charset": "utf8mb4"}
)

# ============================================================================
# JWT 鉴权配置
# ============================================================================
JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY")
if not JWT_SECRET_KEY:
    raise RuntimeError("JWT_SECRET_KEY environment variable is required")
JWT_ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_HOURS = 24

# ============================================================================
# 文件路径配置（保留兼容）
# ============================================================================
ACCOUNTS_FILE = "accounts.json"

# ============================================================================
# OAuth2 / Microsoft Graph 配置
# ============================================================================
TOKEN_URL = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token"
OAUTH_SCOPE = "https://graph.microsoft.com/Mail.Read offline_access"
GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0"
GRAPH_TIMEOUT = 60.0

# ============================================================================
# 缓存配置
# ============================================================================
CACHE_EXPIRE_TIME = 60  # 邮件列表缓存过期时间（秒）
MAX_CACHE_ENTRIES = 500  # 邮件列表缓存最大条目数（防止内存无限增长）
TOKEN_CACHE_SAFETY_MARGIN = 300  # access_token 提前过期秒数（安全余量）

# ============================================================================
# 日志配置
# ============================================================================
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)
