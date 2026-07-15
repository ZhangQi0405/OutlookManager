"""
邮件处理辅助函数模块

提供邮件头字段解码和邮件内容提取功能
"""

import email
import logging
from email.header import decode_header

logger = logging.getLogger(__name__)


def decode_header_value(header_value: str) -> str:
    """
    解码邮件头字段

    处理各种编码格式的邮件头部信息，如Subject、From等

    Args:
        header_value: 原始头部值

    Returns:
        str: 解码后的字符串
    """
    if not header_value:
        return ""

    try:
        decoded_parts = decode_header(str(header_value))
        decoded_string = ""

        for part, charset in decoded_parts:
            if isinstance(part, bytes):
                try:
                    # 使用指定编码或默认UTF-8解码
                    encoding = charset if charset else 'utf-8'
                    decoded_string += part.decode(encoding, errors='replace')
                except (LookupError, UnicodeDecodeError):
                    # 编码失败时使用UTF-8强制解码
                    decoded_string += part.decode('utf-8', errors='replace')
            else:
                decoded_string += str(part)

        return decoded_string.strip()
    except Exception as e:
        logger.warning(f"Failed to decode header value '{header_value}': {e}")
        return str(header_value) if header_value else ""


def extract_email_content(email_message: email.message.EmailMessage) -> tuple[str, str]:
    """
    提取邮件的纯文本和HTML内容

    Args:
        email_message: 邮件消息对象

    Returns:
        tuple[str, str]: (纯文本内容, HTML内容)
    """
    body_plain = ""
    body_html = ""

    def _decode_payload(part) -> str:
        """解码单个 part 的 payload，多编码备选"""
        payload = part.get_payload(decode=True)
        if not payload:
            return ""
        charsets = [
            part.get_content_charset(),
            'utf-8',
            'gbk',
            'latin-1',
        ]
        for cs in charsets:
            if not cs:
                continue
            try:
                return payload.decode(cs, errors='replace')
            except (LookupError, UnicodeDecodeError):
                continue
        # 最终兜底
        return payload.decode('utf-8', errors='replace')

    try:
        if email_message.is_multipart():
            # walk() 深度遍历所有 part，包含嵌套 multipart
            for part in email_message.walk():
                content_type = part.get_content_type()
                content_disposition = str(part.get('Content-Disposition', '') or '')
                maintype = part.get_content_maintype()

                # 跳过 multipart 容器本身（它没有实际内容）
                if maintype == 'multipart':
                    continue

                # 跳过附件（有 filename 或明确标记为 attachment）
                filename = part.get_filename()
                if filename or 'attachment' in content_disposition.lower():
                    continue

                if content_type == 'text/html' and not body_html:
                    body_html = _decode_payload(part)
                elif content_type == 'text/plain' and not body_plain:
                    body_plain = _decode_payload(part)
        else:
            content_type = email_message.get_content_type()
            content = _decode_payload(email_message)
            if content_type == 'text/html':
                body_html = content
            else:
                body_plain = content

    except Exception as e:
        logger.error(f"Error extracting email content: {e}")

    return body_plain.strip(), body_html.strip()


def extract_attachments(email_message: email.message.EmailMessage) -> list:
    """
    提取邮件中所有附件的元数据（不含内容）

    Returns:
        list of dict: [{index, filename, content_type, size}, ...]
    """
    attachments = []
    idx = 0
    try:
        for part in email_message.walk():
            maintype = part.get_content_maintype()
            if maintype == 'multipart':
                continue

            filename = part.get_filename()
            content_disposition = str(part.get('Content-Disposition', '') or '')

            # 判断是附件：有文件名 或 明确标记为 attachment
            is_attachment = bool(filename) or 'attachment' in content_disposition.lower()
            if not is_attachment:
                idx += 1
                continue

            if filename:
                filename = decode_header_value(filename)
            else:
                filename = f'attachment_{idx}'

            payload = part.get_payload(decode=True)
            size = len(payload) if payload else 0

            attachments.append({
                'index': idx,
                'filename': filename,
                'content_type': part.get_content_type(),
                'size': size,
            })
            idx += 1
    except Exception as e:
        logger.error(f"Error extracting attachments: {e}")

    return attachments


def get_attachment_data(email_message: email.message.EmailMessage, index: int):
    """
    提取指定索引的附件内容

    Returns:
        tuple: (filename, content_type, bytes) 或 None
    """
    idx = 0
    try:
        for part in email_message.walk():
            maintype = part.get_content_maintype()
            if maintype == 'multipart':
                continue

            if idx == index:
                filename = part.get_filename()
                content_disposition = str(part.get('Content-Disposition', '') or '')
                is_attachment = bool(filename) or 'attachment' in content_disposition.lower()
                if not is_attachment:
                    return None

                if filename:
                    filename = decode_header_value(filename)
                else:
                    filename = f'attachment_{index}'

                payload = part.get_payload(decode=True)
                return filename, part.get_content_type(), payload or b''

            idx += 1
    except Exception as e:
        logger.error(f"Error getting attachment data at index {index}: {e}")

    return None
