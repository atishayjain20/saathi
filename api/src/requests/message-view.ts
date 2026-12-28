import { Message } from '@prisma/client';

export type MessageRow = Pick<Message, 'id' | 'senderId' | 'body' | 'createdAt' | 'deletedAt'>;
export const messageView = (message: MessageRow) => ({
  id: message.id,
  senderId: message.senderId,
  // The text of a deleted account is gone.
  body: message.deletedAt ? null : message.body,
  deleted: Boolean(message.deletedAt),
  createdAt: message.createdAt.toISOString(),
});
