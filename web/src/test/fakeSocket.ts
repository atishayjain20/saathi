// A stand-in for socket.io-client (mocked for every test in setup.ts). Tests push server events with `emit`.
type Handler = (payload?: unknown) => void

export class FakeSocket {
  handlers = new Map<string, Set<Handler>>()
  active = true
  connectCalls = 0
  disconnected = false
  constructor(public url: string, public options: { auth?: (callback: (data: object) => void) => void }) {}
  on(event: string, handler: Handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set())
    this.handlers.get(event)!.add(handler)
    return this
  }
  off(event: string, handler?: Handler) {
    if (handler) this.handlers.get(event)?.delete(handler)
    else this.handlers.delete(event)
    return this
  }
  connect() {
    this.connectCalls++
    return this
  }
  disconnect() {
    this.disconnected = true
    return this
  }
  emit(event: string, payload?: unknown) {
    this.handlers.get(event)?.forEach((handler) => handler(payload))
  }
  /** The server accepted the connection (the first time, or again after a drop). */
  serverConnects() {
    this.emit('connect')
  }
  /** The connection broke; socket.io will try to reconnect by itself. */
  connectionDrops() {
    this.emit('disconnect', 'transport close')
  }
  /** The server kicked this socket out; socket.io does not reconnect after this by itself. */
  serverDisconnects() {
    this.emit('disconnect', 'io server disconnect')
  }
  /** What the server would receive as the handshake token. */
  token() {
    let token: unknown
    this.options.auth?.((data) => (token = (data as { token: unknown }).token))
    return token
  }
}

export const sockets: FakeSocket[] = []
export const latestSocket = () => sockets[sockets.length - 1]
export const io = (url: string, options: FakeSocket['options']) => {
  const socket = new FakeSocket(url, options)
  sockets.push(socket)
  return socket
}

/** The socket the app opened (it opens one in an effect, so wait for it). */
export const connectedSocket = () => vi.waitFor(() => (expect(sockets.length).toBeGreaterThan(0), latestSocket()))
