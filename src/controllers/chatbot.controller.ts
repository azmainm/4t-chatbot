import {
  Controller,
  Post,
  Body,
  Get,
  Param,
  ValidationPipe,
  UnauthorizedException,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { ChatbotService } from '../services/chatbot.service';
import { RetrievalService } from '../services/retrieval.service';
import { ReindexService } from '../services/reindex.service';
import { ChatQueryDto, RetrieveDto } from '../common/dto/chat.dto';
import { ReindexDto } from '../common/dto/reindex.dto';
import { ServiceKeyGuard } from '../common/guards/service-key.guard';
import {
  PublicRateLimitGuard,
  keysMatch,
} from '../common/guards/public-rate-limit.guard';
import { RequireServiceKey } from '../common/guards/service-key.decorator';

/**
 * Chat routes for a protected business (the CRM's help articles) need the
 * service key, and retrieve and stats always do; see ServiceKeyGuard. Public
 * website bots stay open. Reindex keeps its own key; health is open.
 */
@Controller('api')
export class ChatbotController {
  constructor(
    private readonly chatbotService: ChatbotService,
    private readonly retrievalService: RetrievalService,
    private readonly reindexService: ReindexService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * POST /api/chat
   * Main chatbot endpoint - RAG-powered Q&A
   */
  @Post('chat')
  @UseGuards(ServiceKeyGuard, PublicRateLimitGuard)
  async chat(@Body(ValidationPipe) dto: ChatQueryDto) {
    const collectionName = dto.collectionName || dto.businessId;

    return await this.chatbotService.chat(
      dto.query,
      dto.businessId,
      collectionName,
      dto.topK,
    );
  }

  /**
   * POST /api/chat/stream
   * SSE streaming chatbot endpoint - RAG-powered Q&A with token-by-token streaming
   */
  @Post('chat/stream')
  @UseGuards(ServiceKeyGuard, PublicRateLimitGuard)
  async chatStream(
    @Body(ValidationPipe) dto: ChatQueryDto,
    @Res() res: Response,
  ) {
    const collectionName = dto.collectionName || dto.businessId;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    try {
      for await (const event of this.chatbotService.chatStream(
        dto.query,
        dto.businessId,
        collectionName,
        dto.topK,
      )) {
        res.write(`event: ${event.event}\ndata: ${event.data}\n\n`);
      }
    } catch (error) {
      res.write(
        `event: error\ndata: ${JSON.stringify({ message: 'Stream failed' })}\n\n`,
      );
    } finally {
      res.end();
    }
  }

  /**
   * POST /api/retrieve
   * Direct retrieval endpoint - returns relevant chunks without generation
   */
  @Post('retrieve')
  @UseGuards(ServiceKeyGuard)
  @RequireServiceKey()
  async retrieve(@Body(ValidationPipe) dto: RetrieveDto) {
    const collectionName = dto.collectionName || dto.businessId;

    return await this.retrievalService.retrieveRelevantChunks(
      dto.query,
      dto.businessId,
      collectionName,
      dto.topK,
    );
  }

  /**
   * GET /api/stats/:businessId/:collectionName
   * Get collection statistics
   */
  @Get('stats/:businessId/:collectionName')
  @UseGuards(ServiceKeyGuard)
  @RequireServiceKey()
  async getStats(
    @Param('businessId') businessId: string,
    @Param('collectionName') collectionName: string,
  ) {
    return await this.retrievalService.getCollectionStats(
      collectionName,
      businessId,
    );
  }

  /**
   * POST /api/reindex
   * Re-embed and upsert document chunks for a business/collection.
   * Protected by CHATBOT_REINDEX_KEY; refused when that key is not set.
   */
  @Post('reindex')
  async reindex(@Body(ValidationPipe) dto: ReindexDto) {
    const expectedKey = this.configService.get<string>('CHATBOT_REINDEX_KEY');
    if (
      !expectedKey ||
      typeof dto.apiKey !== 'string' ||
      !keysMatch(dto.apiKey, expectedKey)
    ) {
      throw new UnauthorizedException('Invalid reindex API key');
    }

    return await this.reindexService.reindex(
      dto.businessId,
      dto.collectionName,
      dto.documents,
    );
  }

  /**
   * GET /api/health
   * Health check endpoint
   */
  @Get('health')
  health() {
    return {
      status: 'ok',
      service: '4T Chatbot RAG System',
      timestamp: new Date().toISOString(),
    };
  }
}
