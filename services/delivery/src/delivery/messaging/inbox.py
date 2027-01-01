"""Idempotent consumers: each message changes the database at most once, even if delivered twice."""

from collections.abc import Awaitable, Callable
from uuid import UUID

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from delivery.db import SessionFactory, transaction
from delivery.messaging.consumer import DuplicateMessageError, IncomingMessage
from delivery.models import ProcessedMessage


async def process_once(session: AsyncSession, consumer: str, message_id: str) -> bool:
    """Records that `consumer` handled `message_id`; False when it was handled before.

    The record commits together with the handler's own changes, so a crash can never
    leave one without the other.
    """
    result = await session.execute(
        insert(ProcessedMessage)
        .values(consumer=consumer, message_id=UUID(message_id))
        .on_conflict_do_nothing()
        .returning(ProcessedMessage.message_id)
    )
    return result.first() is not None


async def handle_once(
    sessions: SessionFactory,
    consumer: str,
    message: IncomingMessage,
    fn: Callable[[AsyncSession], Awaitable[None]],
) -> None:
    """Runs `fn` in a transaction unless this consumer already processed the message.

    Raises DuplicateMessageError for a repeat, so the consumer acks it and counts it.
    """
    async with transaction(sessions) as session:
        if not await process_once(session, consumer, message.envelope.id):
            raise DuplicateMessageError
        await fn(session)
