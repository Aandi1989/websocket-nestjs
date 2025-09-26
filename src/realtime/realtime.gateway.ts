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
}
