import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { AccountSuspendedException } from '../auth/account-suspended.exception';
import { RealtimeService } from '../realtime/realtime.service';
import { UsersService } from '../users/users.service';

// Server to browser only: clients send through the HTTP routes, so this class handles no client events.
// CORS is set by WebOriginIoAdapter. The token is checked at connect time; a ban or a deletion disconnects the user's
// sockets (RealtimeService). shortcut: a token that expires while a socket is open does not drop it.
@WebSocketGateway({ namespace: '/chat' })
export class ChatGateway implements OnGatewayInit, OnGatewayConnection {
  constructor(
    private readonly jwt: JwtService,
    private readonly users: UsersService,
    private readonly realtime: RealtimeService,
  ) {}

  afterInit(server: Namespace) {
    this.realtime.attach(server);
    // Same rules as the HTTP guard: a valid access token, and an active (not banned, not deleted) user.
    server.use(async (socket, next) => {
      try {
        const { sub } = await this.jwt.verifyAsync(socket.handshake.auth?.token);
        socket.data.userId = (await this.users.loadActiveUser(sub)).id;
        next();
      } catch (error) {
        next(new Error(error instanceof AccountSuspendedException ? 'ACCOUNT_SUSPENDED' : 'UNAUTHORIZED'));
      }
    });
  }

  handleConnection(client: Socket) {
    client.join(`user:${client.data.userId}`);
  }
}
