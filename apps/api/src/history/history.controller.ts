import { Controller, Get, Param, Query, Header, StreamableFile } from '@nestjs/common';
import {
  HistoryQuerySchema,
  MileageReportQuerySchema,
  type HistoryList,
  type TruckDetail,
} from '@haulbook/shared';
import { parseBody } from '../common/parse-body';
import { HistoryService } from './history.service';

/** `GET /api/v1/history` — every converted report, newest first (contracts in history.ts). */
@Controller('history')
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  @Get('companies/:id/report.pdf')
  @Header('Content-Type', 'application/pdf')
  @Header('Content-Disposition', 'attachment; filename="company-mileage-report.pdf"')
  @Header('Cache-Control', 'no-store')
  async report(@Param('id') id: string, @Query() query: unknown): Promise<StreamableFile> {
    const period = parseBody(MileageReportQuerySchema, query);
    return new StreamableFile(await this.history.companyPdf(id, period));
  }

  @Get('companies/:id/report')
  mileage(@Param('id') id: string, @Query() query: unknown) {
    return this.history.mileageReport(id, parseBody(MileageReportQuerySchema, query));
  }

  @Get('companies/:id/report.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="mileage-report.csv"')
  @Header('Cache-Control', 'no-store')
  csv(@Param('id') id: string, @Query() query: unknown) {
    return this.history.reportCsv(id, parseBody(MileageReportQuerySchema, query), false);
  }

  @Get('companies/:id/promiles.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="promiles-report.csv"')
  @Header('Cache-Control', 'no-store')
  promiles(@Param('id') id: string, @Query() query: unknown) {
    return this.history.reportCsv(id, parseBody(MileageReportQuerySchema, query), true);
  }

  @Get()
  list(@Query() query: unknown): Promise<HistoryList> {
    return this.history.list(parseBody(HistoryQuerySchema, query));
  }
}

/** `GET /api/v1/trucks/:id` — one truck with its company and conversion history. */
@Controller('trucks')
export class TrucksController {
  constructor(private readonly history: HistoryService) {}

  @Get(':id')
  get(@Param('id') id: string): Promise<TruckDetail> {
    return this.history.truck(id);
  }
}
