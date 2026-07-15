"""
Microsoft Graph 邮件服务模块

提供邮件列表获取、邮件详情查看、附件下载功能
替代原 IMAP 实现，兼容消费级 Outlook/Hotmail 邮箱
"""

import asyncio
import email
import logging
import re
from typing import Any, Optional
from urllib.parse import quote

import httpx
from fastapi import HTTPException

from app.auth import get_access_token
from app.cache import get_cache_key, get_cached_emails, set_cached_emails
from app.config import GRAPH_BASE_URL, GRAPH_TIMEOUT
from app.email_utils import decode_header_value, extract_attachments, extract_email_content, get_attachment_data
from app.models import (
    AccountCredentials,
    AttachmentInfo,
    EmailDetailsResponse,
    EmailItem,
    EmailListResponse,
)

logger = logging.getLogger(__name__)

# Graph 已知文件夹名 → 对外 folder 字段（与前端筛选兼容）
FOLDER_MAP = {
    "inbox": ("inbox", "INBOX"),
    "junk": ("junkemail", "Junk"),
}

MESSAGE_SELECT = "id,subject,from,receivedDateTime,isRead,hasAttachments"


def _graph_error_detail(status_code: int, body_text: str = "") -> str:
    """将 Graph HTTP 错误映射为可读中文提示"""
    if status_code == 401:
        return "邮箱无 Mail.Read 权限或令牌已失效，请重新授权"
    if status_code == 403:
        return "邮箱无 Mail.Read 权限，请重新授权该邮箱"
    if status_code == 404:
        return "邮件不存在或已被删除"
    if status_code == 429:
        return "微软限流，请稍后重试"
    if status_code >= 500:
        return "Microsoft Graph 服务异常，请稍后重试"
    snippet = (body_text or "")[:200]
    return f"获取邮件失败 (HTTP {status_code})" + (f": {snippet}" if snippet else "")


def _raise_graph_http(response: httpx.Response) -> None:
    raise HTTPException(
        status_code=502 if response.status_code >= 500 else 400,
        detail=_graph_error_detail(response.status_code, response.text),
    )


async def _graph_request(
    method: str,
    path: str,
    access_token: str,
    *,
    params: Optional[dict] = None,
    headers: Optional[dict] = None,
    accept: str = "application/json",
    retries: int = 2,
) -> httpx.Response:
    """发起 Graph API 请求（忽略系统代理；对 429/503 有限次重试）"""
    url = f"{GRAPH_BASE_URL}{path}"
    req_headers = {
        "Authorization": f"Bearer {access_token}",
        "Accept": accept,
    }
    if headers:
        req_headers.update(headers)

    last_response: Optional[httpx.Response] = None
    for attempt in range(retries + 1):
        try:
            async with httpx.AsyncClient(timeout=GRAPH_TIMEOUT, trust_env=False) as client:
                response = await client.request(method, url, params=params, headers=req_headers)
        except httpx.TimeoutException as e:
            logger.error(f"Graph timeout {path}: {e}")
            if attempt < retries:
                await asyncio.sleep(0.8 * (attempt + 1))
                continue
            raise HTTPException(status_code=504, detail="连接 Microsoft Graph 超时")
        except httpx.RequestError as e:
            logger.error(f"Graph network error {path}: {e}")
            if attempt < retries:
                await asyncio.sleep(0.8 * (attempt + 1))
                continue
            raise HTTPException(status_code=500, detail="连接 Microsoft Graph 失败")

        if response.status_code in (429, 503) and attempt < retries:
            retry_after = response.headers.get("Retry-After")
            try:
                wait = float(retry_after) if retry_after else 0.8 * (attempt + 1)
            except ValueError:
                wait = 0.8 * (attempt + 1)
            logger.warning(f"Graph {response.status_code} {path}, retry in {wait}s")
            await asyncio.sleep(min(wait, 5.0))
            last_response = response
            continue

        if response.status_code >= 400:
            logger.error(f"Graph {response.status_code} {path}: {response.text[:300]}")
            _raise_graph_http(response)
        return response

    if last_response is not None:
        _raise_graph_http(last_response)
    raise HTTPException(status_code=500, detail="连接 Microsoft Graph 失败")


async def _safe_folder_total(access_token: str, graph_folder: str) -> int:
    """读取 totalItemCount；失败时返回 0，不阻断另一侧文件夹"""
    try:
        return await _folder_total(access_token, graph_folder)
    except HTTPException as e:
        logger.warning(f"folder total failed for {graph_folder}: {e.detail}")
        return 0


async def _safe_list_folder_messages(
    access_token: str,
    graph_folder: str,
    folder_label: str,
    *,
    top: int,
    skip: int = 0,
) -> list[EmailItem]:
    """拉取文件夹列表；失败时返回空列表"""
    try:
        return await _list_folder_messages(
            access_token, graph_folder, folder_label, top=top, skip=skip
        )
    except HTTPException as e:
        logger.warning(f"list messages failed for {graph_folder}: {e.detail}")
        return []


def _parse_from_address(from_obj: Any) -> str:
    """解析 Graph from 字段为展示字符串"""
    if not from_obj:
        return "(Unknown Sender)"
    email_addr = from_obj.get("emailAddress") or {}
    name = (email_addr.get("name") or "").strip()
    address = (email_addr.get("address") or "").strip()
    if name and address:
        return f"{name} <{address}>"
    return address or name or "(Unknown Sender)"


def _sender_initial(from_email: str) -> str:
    match = re.search(r"([a-zA-Z])", from_email or "")
    return match.group(1).upper() if match else "?"


def _message_to_item(msg: dict, folder_label: str) -> EmailItem:
    from_email = _parse_from_address(msg.get("from"))
    return EmailItem(
        message_id=msg.get("id") or "",
        folder=folder_label,
        subject=msg.get("subject") or "(No Subject)",
        from_email=from_email,
        date=msg.get("receivedDateTime") or "",
        is_read=bool(msg.get("isRead")),
        has_attachments=bool(msg.get("hasAttachments")),
        sender_initial=_sender_initial(from_email),
    )


async def _folder_total(access_token: str, graph_folder: str) -> int:
    """读取文件夹 totalItemCount"""
    resp = await _graph_request(
        "GET",
        f"/me/mailFolders/{graph_folder}",
        access_token,
        params={"$select": "totalItemCount"},
    )
    data = resp.json()
    return int(data.get("totalItemCount") or 0)


async def _list_folder_messages(
    access_token: str,
    graph_folder: str,
    folder_label: str,
    *,
    top: int,
    skip: int = 0,
) -> list[EmailItem]:
    """分页拉取单个文件夹邮件列表"""
    params = {
        "$select": MESSAGE_SELECT,
        "$orderby": "receivedDateTime desc",
        "$top": str(max(1, top)),
    }
    if skip > 0:
        params["$skip"] = str(skip)

    resp = await _graph_request(
        "GET",
        f"/me/mailFolders/{graph_folder}/messages",
        access_token,
        params=params,
    )
    data = resp.json()
    return [_message_to_item(m, folder_label) for m in data.get("value") or []]


async def list_emails(
    credentials: AccountCredentials,
    folder: str,
    page: int,
    page_size: int,
    force_refresh: bool = False,
) -> EmailListResponse:
    """获取邮件列表（Graph）"""
    cache_key = get_cache_key(credentials.email, folder, page, page_size)
    cached_result = get_cached_emails(cache_key, force_refresh)
    if cached_result:
        return cached_result

    access_token = await get_access_token(credentials)

    try:
        if folder in ("inbox", "junk"):
            graph_folder, folder_label = FOLDER_MAP[folder]
            skip = (page - 1) * page_size
            total, items = await asyncio.gather(
                _folder_total(access_token, graph_folder),
                _list_folder_messages(
                    access_token,
                    graph_folder,
                    folder_label,
                    top=page_size,
                    skip=skip,
                ),
            )
        else:
            # folder=all：两侧各取 page*page_size，合并排序后切片
            # 单侧失败不阻断另一侧（微软偶发 503）
            need = page * page_size
            (inbox_total, inbox_items), (junk_total, junk_items) = await asyncio.gather(
                asyncio.gather(
                    _safe_folder_total(access_token, "inbox"),
                    _safe_list_folder_messages(
                        access_token, "inbox", "INBOX", top=need, skip=0
                    ),
                ),
                asyncio.gather(
                    _safe_folder_total(access_token, "junkemail"),
                    _safe_list_folder_messages(
                        access_token, "junkemail", "Junk", top=need, skip=0
                    ),
                ),
            )
            merged = inbox_items + junk_items
            if not merged and inbox_total == 0 and junk_total == 0:
                # 两侧都空且 total 都为 0：可能是双侧 Graph 故障
                # 再直接试一次 inbox 硬失败，把真实错误抛给前端
                try:
                    await _folder_total(access_token, "inbox")
                except HTTPException:
                    raise
            merged.sort(key=lambda x: x.date or "", reverse=True)
            start = (page - 1) * page_size
            end = start + page_size
            items = merged[start:end]
            total = inbox_total + junk_total
            # total 失败回退为已拉到的数量估算
            if total == 0 and merged:
                total = len(merged)

        result = EmailListResponse(
            email_id=credentials.email,
            folder_view=folder,
            page=page,
            page_size=page_size,
            total_emails=total,
            emails=items,
        )
        set_cached_emails(cache_key, result)
        return result

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error listing emails for {credentials.email}: {e}")
        raise HTTPException(status_code=500, detail=f"获取邮件列表失败: {e}")


async def _fetch_message_mime(access_token: str, message_id: str) -> bytes:
    """拉取单封邮件原始 MIME"""
    # Graph id 可能含 +/= 等字符，路径段需编码
    encoded_id = quote(message_id, safe="")
    resp = await _graph_request(
        "GET",
        f"/me/messages/{encoded_id}/$value",
        access_token,
        accept="*/*",
    )
    return resp.content


async def get_email_details(
    credentials: AccountCredentials, message_id: str
) -> EmailDetailsResponse:
    """获取邮件详细内容（Graph MIME + 本地解析）"""
    if not message_id:
        raise HTTPException(status_code=400, detail="message_id 不能为空")

    access_token = await get_access_token(credentials)

    try:
        raw_email = await _fetch_message_mime(access_token, message_id)
        msg = email.message_from_bytes(raw_email)

        subject = decode_header_value(msg.get("Subject", "(No Subject)"))
        from_email = decode_header_value(msg.get("From", "(Unknown Sender)"))
        to_email = decode_header_value(msg.get("To", "(Unknown Recipient)"))
        date_str = msg.get("Date", "") or ""

        body_plain, body_html = extract_email_content(msg)
        raw_attachments = extract_attachments(msg)
        attachments = [
            AttachmentInfo(
                index=a["index"],
                filename=a["filename"],
                content_type=a["content_type"],
                size=a["size"],
            )
            for a in raw_attachments
        ]

        return EmailDetailsResponse(
            message_id=message_id,
            subject=subject,
            from_email=from_email,
            to_email=to_email,
            date=date_str,
            body_plain=body_plain if body_plain else None,
            body_html=body_html if body_html else None,
            attachments=attachments,
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting email details for {credentials.email}: {e}")
        raise HTTPException(status_code=500, detail=f"获取邮件详情失败: {e}")


async def download_email_attachment(
    credentials: AccountCredentials, message_id: str, attachment_index: int
):
    """下载指定附件（从 MIME 中按 index 提取）"""
    if not message_id:
        raise HTTPException(status_code=400, detail="message_id 不能为空")

    access_token = await get_access_token(credentials)

    try:
        raw_email = await _fetch_message_mime(access_token, message_id)
        msg = email.message_from_bytes(raw_email)
        result = get_attachment_data(msg, attachment_index)
        if not result:
            raise HTTPException(status_code=404, detail="附件不存在")
        return result
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error downloading attachment for {credentials.email}: {e}")
        raise HTTPException(status_code=500, detail=f"下载附件失败: {e}")