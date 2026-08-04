import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { chatMessages } from '../../db/schema.mjs';

export async function listMessages(userId, applicationId) {
  return db
    .select({ id: chatMessages.id, role: chatMessages.role, content: chatMessages.content, createdAt: chatMessages.createdAt })
    .from(chatMessages)
    .where(and(eq(chatMessages.userId, userId), eq(chatMessages.applicationId, applicationId)))
    .orderBy(asc(chatMessages.createdAt));
}

export async function hasMessages(userId, applicationId) {
  const rows = await db
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(and(eq(chatMessages.userId, userId), eq(chatMessages.applicationId, applicationId)))
    .limit(1);
  return rows.length > 0;
}

export async function createMessage(userId, applicationId, role, content) {
  const [row] = await db
    .insert(chatMessages)
    .values({ userId, applicationId, role, content })
    .returning({ id: chatMessages.id, role: chatMessages.role, content: chatMessages.content, createdAt: chatMessages.createdAt });
  return row;
}
