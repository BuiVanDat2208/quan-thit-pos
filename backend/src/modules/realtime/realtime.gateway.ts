import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { buildPaymentSpeechText } from '../../common/utils/vietnamese-number';

export interface PaymentReceivedPayload {
  orderId: string;
  orderCode: string;
  amount: number;
  bankAccountNo: string;
  content: string;
  at: string;
  speechText?: string;
}

@WebSocketGateway({
  namespace: '/realtime',
  cors: { origin: '*', credentials: true },
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string) ||
        (client.handshake.headers?.authorization as string)?.replace(/^Bearer\s+/i, '') ||
        (client.handshake.query?.token as string);

      if (!token) {
        this.logger.warn(`Socket ${client.id} rejected: missing JWT token`);
        client.disconnect(true);
        return;
      }

      const secret = this.configService.get<string>('JWT_SECRET', 'dev-jwt-secret-key');
      const payload = await this.jwtService.verifyAsync(token, { secret });
      client.data.user = payload;

      const storeId =
        (client.handshake.auth?.storeId as string) ||
        (client.handshake.query?.storeId as string) ||
        (client.handshake.headers?.['x-store-id'] as string);

      if (storeId) {
        await client.join(`store:${storeId}`);
        this.logger.log(`Socket ${client.id} joined store:${storeId}`);
      }
    } catch (err: any) {
      this.logger.warn(`Socket ${client.id} auth failed: ${err?.message}`);
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.debug(`Socket disconnected: ${client.id}`);
  }

  @SubscribeMessage('join.store')
  async handleJoinStore(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { storeId: string },
  ) {
    if (data?.storeId) {
      await client.join(`store:${data.storeId}`);
      return { joined: `store:${data.storeId}` };
    }
    return { joined: null };
  }

  emitPaymentReceived(storeId: string, payload: PaymentReceivedPayload) {
    const enriched: PaymentReceivedPayload = {
      ...payload,
      speechText: payload.speechText || buildPaymentSpeechText(payload.amount),
    };
    this.server?.to(`store:${storeId}`).emit('payment.received', enriched);
  }

  emitOrderUpdated(storeId: string, order: any) {
    this.server?.to(`store:${storeId}`).emit('order.updated', order);
  }

  emitInventoryUpdated(storeId: string, data: any) {
    this.server?.to(`store:${storeId}`).emit('inventory.updated', data);
  }
}
