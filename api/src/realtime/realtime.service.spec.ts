import { RealtimeService } from './realtime.service';

function setup() {
  const room = { emit: jest.fn(), disconnectSockets: jest.fn() };
  const namespace = { to: jest.fn().mockReturnValue(room), in: jest.fn().mockReturnValue(room) };
  const service = new RealtimeService();
  service.attach(namespace as never);
  return { service, namespace, room };
}

describe('RealtimeService', () => {
  it('emits to the per-user rooms', () => {
    const { service, namespace, room } = setup();

    service.emit(['a', 'b'], 'message', { x: 1 });

    expect(namespace.to).toHaveBeenCalledWith(['user:a', 'user:b']);
    expect(room.emit).toHaveBeenCalledWith('message', { x: 1 });
  });

  it('tells both sides of every cancelled request', () => {
    const { service, namespace, room } = setup();

    service.emitCancelled([{ id: 'r1', fromUserId: 'a', toUserId: 'b' }]);

    expect(namespace.to).toHaveBeenCalledWith(['user:a', 'user:b']);
    expect(room.emit).toHaveBeenCalledWith('request-updated', { requestId: 'r1', status: 'CANCELLED' });
  });

  it('disconnects every socket of a user, closing the connection', () => {
    const { service, namespace, room } = setup();

    service.disconnectUser('a');

    expect(namespace.in).toHaveBeenCalledWith('user:a');
    expect(room.disconnectSockets).toHaveBeenCalledWith(true);
  });

  it('does nothing before the gateway has attached (no socket server yet)', () => {
    const service = new RealtimeService();
    expect(() => service.emit(['a'], 'x', {})).not.toThrow();
    expect(() => service.disconnectUser('a')).not.toThrow();
  });
});
