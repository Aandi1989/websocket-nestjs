# из корня репо
yarn
yarn start:dev
# сервер поднимется на http://localhost:3000


Проверка Socket.IO: открой в браузере
http://localhost:3000/socket.io/?EIO=4&transport=polling — должен вернуться handshake-пакет, начинающийся с 0{...}.

2) Открыть тестовый клиент

Файл client.html открывается двойным кликом (как file://...) — он подключается к серверу по адресу http://localhost:3000 и подтягивает клиентскую библиотеку Socket.IO с сервера.

3) Подключение (Connect)

Поле Username — это твой userId (мы эмулируем JWT и передаём его в рукопожатии).
Нажми Connect → статус станет Connected (зелёная точка), в логе появится server:hello.
Хоть это и «mock-JWT», логика такая же, как с настоящим: на сервере берём userId из токена и садим сокет в личную комнату user:<userId>.

4) Общая комната (Rooms)

Введи имя комнаты (например, room1) в поле Room.
Нажми Join room — в логе появятся server:joined и server:roomUsers.
Открой второй экземпляр client.html в другой вкладке/окне, тоже Connect, введи ту же комнату, Join room.
Теперь:
При входе/выходе видны события server:userJoined / server:userLeft.
Сообщения через поле Message и кнопку Send to room видны всем в комнате.
Индикатор «печатает…» работает между участниками комнаты.

5) Пинг/понг (проверка связи)

Кнопка Send "client:ping" отправляет событие client:ping.
Сервер отвечает событием server:pong (видно в логе).

6) Личные сообщения (Direct Message, DM)

В блоке DM:
DM to (userId) — укажи целевого пользователя (например, bob).
DM text — текст сообщения.
Нажми Send DM (или Enter в поле текста).
Получатель увидит в логе: <= [server:dm] from=<sender> text="...".
Отправитель увидит echo: <= [server:dm:sent] to=<target> text="...".
Важно: DM отправляются во все сессии получателя (все его вкладки/устройства), потому что используется личная комната user:<userId>.

7) Что где в коде (быстрая карта)

src/realtime/realtime.gateway.ts
handleConnection — читает токен из socket.handshake.auth.token, извлекает userId, присоединяет сокет к user:<userId>.
@SubscribeMessage('client:ping') → отвечает server:pong.
@SubscribeMessage('client:join') / client:leave → работа с комнатами, счётчик участников, уведомления.
@SubscribeMessage('client:message') → широковещательное сообщение внутри комнаты.
@SubscribeMessage('client:typing') → индикатор набора (отправляется «всем, кроме отправителя»).
@SubscribeMessage('client:dm') → личные сообщения: this.io.to('user:<toUserId>').emit('server:dm', ...).
client.html
Кнопки Connect/Disconnect/Ping.
Поля Room/Message/DM и соответствующие кнопки.
Логи всех входящих/исходящих событий.
Токен эмулируется функцией, куда подставляется Username как sub (payload mock-JWT).

8) Типичные проверки/проблемы

Не подключается клиент: проверь, что сервер на http://localhost:3000. Если порт другой — поправь SERVER_URL и <script src="http://localhost:<port>/socket.io/socket.io.js"> в client.html.
Join room не работает: должно быть Connected, иначе кнопки для комнат неактивны. Проверь, что обработчики кнопок не вложены друг в друга (мы это уже исправили).
DM не приходит: убедись, что Username у получателя совпадает с DM to. Например, отправляешь to=bob, а получатель подключился как bob.
Две вкладки одного пользователя: обе получают DM (так и задумано).

9) Как быстро показать демо «вдвойне»

Открой две вкладки client.html.
Вкладка 1: Username=alice, Connect, Room=room1, Join room.
Вкладка 2: Username=bob, Connect, Room=room1, Join room.
Любая отправка Message видна сразу в обеих вкладках.
DM: в вкладке alice → DM to=bob, DM text=Hi! → Send DM → у bob появится входящее DM, у alice — echo.

10) Что улучшить, если захочешь

Реальная проверка JWT (вместо mock): socket.handshake.auth.token → verify() → получить sub.
Redis adapter для масштабирования нескольких инстансов.
Рейтлимит на события client:message / client:dm.
Валидация DTO (class-validator) и централизованная обработка ошибок.
Небольшой UI-рефактор (модули, стили, история сообщений в памяти/БД).