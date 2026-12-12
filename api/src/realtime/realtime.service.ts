import { Injectable } from '@nestjs/common';
import { Namespace } from 'socket.io';

// The way any service reaches the browsers that are connected. The chat gateway attaches the socket server at startup.
// Kept apart from the gateway so the users, admin and blocks services can use it without importing the gateway's module.
@Injectable()
export class RealtimeService {
  private server?: Namespace;

  attach(server: Namespace) {
    this.server = server;
  }

  emit(userIds: string[], event: string, payload: object) {
    this.server?.to(userIds.map((id) => `user:${id}`)).emit(event, payload);
  }

  emitCancelled(requests: { id: string; fromUserId: string; toUserId: string }[]) {
    for (const request of requests) {
      this.emit([request.fromUserId, request.toUserId], 'request-updated', { requestId: request.id, status: 'CANCELLED' });
    }
  }

  disconnectUser(userId: string) {
    this.server?.in(`user:${userId}`).disconnectSockets(true);
  }
}
