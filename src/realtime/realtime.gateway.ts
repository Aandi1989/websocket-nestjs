import {
  WebSocketGateway,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';



@WebSocketGateway({
  cors: { origin: '*' },            // на dev разрешаем всё, позже изменим
  namespace: '/',                   // корневой namespace
})
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private io!: Server;

  afterInit(server: Server) {
    this.io = server;
    console.log('[WS] Gateway инициализирован');
  }

  // Вызывается когда клиент подключился
  handleConnection(client: Socket) {
    console.log('[WS] Клиент подключился:', client.id);
    // Можно отправить приветствие конкретному клиенту:
    client.emit('server:hello', { message: 'Добро пожаловать!' }); // сервер -> только этот клиент
  }

  handleDisconnect(client: Socket) {
    console.log('[WS] Клиент отключился:', client.id);
  }

  /* Обработчик входящего пользовательского события от клиента с именем client:ping.
  Когда клиент его пришлет, мы отвечаем client.emit('server: pong, {...}') 
  Внутри onClientPing мы можем:
    - Ответить этому же клиенту: client.emit('server:pong', {...}).
    - Отправить всем подключённым: this.io.emit('server:pong', {...}).
    - Отправить в комнату: this.io.to('room1').emit(...)
    - Отправить всем, кроме этого клиента: client.broadcast.emit(...).
  */
  @SubscribeMessage('client:ping')
  onClientPing(@ConnectedSocket() client: Socket, @MessageBody() payload: any) {
    console.log('[WS] PING от', client.id, 'payload=', payload);
    client.emit('server:pong', { ts: Date.now() });
  }


  /* Напоминалка:
    client.emit(...) — сервер → только этот клиент.
    client.to(room).emit(...) — сервер → всем в комнате, кроме этого клиента.
    this.io.to(room).emit(...) — сервер → всем в комнате, включая отправителя.
    client.join(room) / client.leave(room) — вступить/выйти из комнаты.
    client.data — удобное место хранить данные пользователя (имя, роли и т.д.) в рамках соединения.
  */

  // === Вход в комнату ===
  @SubscribeMessage('client:join')
  async onJoinRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { room: string; username?: string },
  ) {
    const room = (payload?.room || '').trim();
    if (!room) {
      // Возвращаем читаемую ошибку только отправителю
      client.emit('server:error', { message: 'Имя комнаты не может быть пустым' });
      return;
    }

    // Сохраняем имя пользователя в сокете (локальное состояние соединения)
    client.data.username = payload?.username || `User-${client.id.slice(0, 4)}`;

    // Вступаем в комнату (Socket.IO сам создаст комнату при первом join)
    await client.join(room);

    // Сообщим самому клиенту, что он в комнате
    client.emit('server:joined', { room, username: client.data.username });

    // Уведомим всех остальных в комнате (кроме этого клиента),
    // что новый пользователь присоединился
    client.to(room).emit('server:userJoined', {
      room,
      username: client.data.username,
      clientId: client.id,
    });

    // Отправим всем в комнате текущее количество участников (для наглядности)
    // fetchSockets() — список сокетов в комнате; length — их число
    const sockets = await this.io.in(room).fetchSockets();
    this.io.to(room).emit('server:roomUsers', { room, count: sockets.length });
  }

  // === Выход из комнаты ===
  @SubscribeMessage('client:leave')
  async onLeaveRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { room: string },
  ) {
    const room = (payload?.room || '').trim();
    if (!room) return;

    await client.leave(room);

    // Уведомим остальных в этой комнате
    client.to(room).emit('server:userLeft', {
      room,
      username: client.data.username,
      clientId: client.id,
    });

    // Обновим счётчик участников
    const sockets = await this.io.in(room).fetchSockets();
    this.io.to(room).emit('server:roomUsers', { room, count: sockets.length });

    // Подтвердим самому клиенту, что он вышел
    client.emit('server:left', { room });
  }

  // === Отправка сообщения в комнату ===
  @SubscribeMessage('client:message')
  async onRoomMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { room: string; text: string },
  ) {
    const room = (payload?.room || '').trim();
    const text = (payload?.text || '').toString();

    if (!room || !text) {
      client.emit('server:error', { message: 'Нужны room и text' });
      return;
    }

    // Отправим ВСЕМ в комнате (включая отправителя)
    this.io.to(room).emit('server:message', {
      room,
      from: client.data.username || client.id,
      text,
      ts: Date.now(),
    });
  }

  // === Индикатор набора текста ===
  @SubscribeMessage('client:typing')
  async onTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { room: string; isTyping: boolean },
  ) {
    const room = (payload?.room || '').trim();
    const isTyping = !!payload?.isTyping;
    if (!room) return;

    // Покажем ИНДИКАТОР всем в комнате, КРОМЕ самого отправителя
    client.to(room).emit('server:typing', {
      room,
      from: client.data.username || client.id,
      isTyping,
      ts: Date.now(),
    });
  }
}
