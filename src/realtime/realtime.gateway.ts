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


/* Пример если бы мы работали с БД.
   В БД нужны примерно такие поля:
   messages: { id, fromUserId, toUserId (nullable для DM), room (nullable для комнат),
                text, createdAt, deliveredAt (nullable), readAt (nullable) }
   Индексы: (toUserId, createdAt), (room, createdAt)
*/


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

    // --- ВСПОМОГАТЕЛЬНО: достать userId из "Bearer ..." или из mock-JWT ---
    // 1) Если приходит реальный JWT: "xxx.yyy.zzz" → берём payload (часть yyy), поля sub|userId
    // 2) Если строка вида "user:alice" → берём "alice"
    // 3) Иначе возвращаем сам токен как userId (эмуляция)
    private parseUserIdFromToken(token?: string): string | null {
        if (!token) return null;

        token = token.replace(/^Bearer\s+/i, '').trim(); // срежем "Bearer "

        const parts = token.split('.');
        if (parts.length === 3) {
            try {
                const payloadStr = Buffer.from(parts[1], 'base64url').toString('utf8');
                const payload = JSON.parse(payloadStr);
                return payload.sub || payload.userId || null;
            } catch {
                // не получилось распарсить — пойдём дальше
            }
        }

        const m = token.match(/^user:(.+)$/);
        if (m) return m[1];

        // Фолбэк: просто используем строку токена как userId
        return token;
    }

    // Вызывается когда клиент подключился
    handleConnection(client: Socket) {
        // 1) Забираем токен из рукопожатия (браузерный Socket.IO НЕ может ставить Authorization header,
        //    поэтому используем auth.token или query.token)
        const token =
            (client.handshake.auth?.token as string) ||
            (client.handshake.query?.token as string) ||
            undefined;

        // 2) Эмулированная "проверка": достанем userId (в проде тут будет verify JWT)
        const userId = this.parseUserIdFromToken(token) || client.id;

        // 3) Сохраним userId внутри сокета и присоединимся к личной комнате
        client.data.userId = userId;
        client.join(`user:${userId}`);   // <<< Личная комната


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

        /* СЮДА: сохранить комнатное сообщение в БД
           INSERT INTO messages(fromUserId, room, text, createdAt)
           VALUES (from, room, text, now())
           вернуть id/createdAt
        */


        // Отправим ВСЕМ в комнате (включая отправителя)
        this.io.to(room).emit('server:message', {
            room,
            from: client.data.username || client.id,
            text,
            /* СЮДА: id/createdAt из БД */
            ts: Date.now(), /* dbMessage.createdAt */
        });
    }

    // --- Личные сообщения (DM) ---
    // Клиент шлёт: { toUserId, text }
    // Мы НЕ доверяем from из клиента — берём его из client.data.userId
    @SubscribeMessage('client:dm')
    onDirectMessage(
        @ConnectedSocket() client: Socket,
        @MessageBody() dto: { toUserId: string; text: string },
    ) {
        const from = client.data?.userId as string | undefined;
        if (!from) {
            client.emit('server:error', { message: 'Нет userId в соединении' });
            return;
        }
        if (!dto?.toUserId || !dto?.text) {
            client.emit('server:error', { message: 'Нужны поля toUserId и text' });
            return;
        }

        /* СЮДА: сохранить личное сообщение в БД
           INSERT INTO messages(fromUserId, toUserId, text, createdAt)
           VALUES (from, dto.toUserId, dto.text, now())
           Вернуть id/createdAt для последующей отправки клиентам
        */

        // Отправим получателю (всем его сессиям/устройствам)
        this.io.to(`user:${dto.toUserId}`).emit('server:dm', {
            from,
            text: dto.text,
            /* СЮДА: подставить реальные id и createdAt из БД */
            ts: Date.now(), /* dbMessage.createdAt */
        });

        // (Опционально) echo отправителю — чтобы отрисовать у него сразу
        client.emit('server:dm:sent',
            {
                to: dto.toUserId,
                text: dto.text,
                /* СЮДА: тот же id/createdAt из БД */
                ts: Date.now()  /* dbMessage.createdAt */
            });
    }

    // Клиент просит историю личных сообщений с конкретным пользователем
    @SubscribeMessage('client:history:dm')
    async onDmHistory(
        @ConnectedSocket() client: Socket,
        @MessageBody() dto: { withUserId: string; limit?: number; beforeId?: string },
    ) {
        const me = client.data?.userId;

        /* СЮДА: выбрать из БД переписку между me и dto.withUserId
           SELECT * FROM messages
           WHERE (fromUserId = me AND toUserId = dto.withUserId)
              OR (fromUserId = dto.withUserId AND toUserId = me)
           [AND id < beforeId] -- если нужна пагинация "в прошлое"
           ORDER BY createdAt DESC
           LIMIT dto.limit || 50
        */

        client.emit('server:history:dm', {
            withUserId: dto.withUserId,
            // /* СЮДА: массив сообщений из БД, отсортированный по createdAt возрастающе/убывающе */
            items: /* dbMessages */[],
        });
    }

    // Клиент просит историю сообщений комнаты
    @SubscribeMessage('client:history:room')
    async onRoomHistory(
        @ConnectedSocket() client: Socket,
        @MessageBody() dto: { room: string; limit?: number; beforeId?: string },
    ) {
        const room = (dto?.room || '').trim();

        /* СЮДА: выбрать из БД сообщения по комнате
           SELECT * FROM messages
           WHERE room = room
           [AND id < beforeId]
           ORDER BY createdAt DESC
           LIMIT dto.limit || 50
        */

        client.emit('server:history:room', {
            room,
            items: /* dbMessages */[],
        });
    }


    // Клиент-получатель сообщает, что сообщение доставлено на устройство
    @SubscribeMessage('client:dm:delivered')
    async onDmDelivered(
        @ConnectedSocket() client: Socket,
        @MessageBody() dto: { messageId: string },
    ) {
        const me = client.data?.userId;

        /* СЮДА: UPDATE messages SET deliveredAt = now()
           WHERE id = dto.messageId AND toUserId = me
        */

        /* СЮДА: опционально — уведомить отправителя, что deliveredAt обновлён */
    }

    // Клиент-получатель сообщает, что сообщение прочитано
    @SubscribeMessage('client:dm:read')
    async onDmRead(
        @ConnectedSocket() client: Socket,
        @MessageBody() dto: { messageId: string },
    ) {
        const me = client.data?.userId;

         /* СЮДА: UPDATE messages SET readAt = now()
            WHERE id = dto.messageId AND toUserId = me
         */

         /* СЮДА: опционально — уведомить отправителя, что readAt обновлён */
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
