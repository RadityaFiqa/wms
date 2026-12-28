import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { StackCardService } from './stack-card.service';

/**
 * Kartu Tumpukan opened from a scanned QR code, without login. Every read takes
 * the uuid of a tumpukan and is limited to the warehouse of that tumpukan.
 */
@Controller('public-stack-cards')
export class StackCardPublicController {
  constructor(private readonly service: StackCardService) {}

  @Get()
  async findAll(
    @Query('locationUuid') locationUuid?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('snapshotDate') snapshotDate?: string,
  ) {
    const location = await this.service.findPublicLocation(locationUuid);
    return this.service.findAll(location.warehouseId, {
      search,
      page,
      limit,
      locationName: location.displayName,
      snapshotDate,
      isPublished: 'true', // strictly published only for public access
    });
  }

  /** Name, warehouse and last Odoo sync of the tumpukan */
  @Get('info')
  async getInfo(@Query('locationUuid') locationUuid?: string) {
    return this.service.getPublicInfo(locationUuid);
  }

  /** Published kartu tumpukan of a tumpukan as a spreadsheet */
  @Get('export/xlsx')
  async exportXlsx(
    @Res() res: Response,
    @Query('locationUuid') locationUuid?: string,
    @Query('search') search?: string,
    @Query('snapshotDate') snapshotDate?: string,
    @Query('printedBy') printedBy?: string,
  ) {
    const location = await this.service.findPublicLocation(locationUuid);
    const file = await this.service.exportXlsx(
      location.warehouseId,
      {
        search,
        locationName: location.displayName,
        snapshotDate,
        isPublished: 'true', // strictly published only for public access
      },
      // Name shown on "Dicetak Oleh", sent by the page when someone is signed in
      printedBy?.slice(0, 100),
    );
    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename=${file.filename}`,
      'Content-Length': file.buffer.length,
    });
    res.end(file.buffer);
  }

  @Get('snapshot-dates')
  async getSnapshotDates(@Query('locationUuid') locationUuid?: string) {
    const location = await this.service.findPublicLocation(locationUuid);
    return this.service.getSnapshotDates(location.warehouseId, true); // onlyPublished = true
  }

  @Get('stock-opname')
  async getLatestOpnameCalculation(
    @Query('locationUuid') locationUuid?: string,
  ) {
    const location = await this.service.findPublicLocation(locationUuid);
    return this.service.getLatestOpnameCalculation(
      location.warehouseId,
      location.id,
    );
  }

  /** Other tumpukan in the same warehouse as the scanned one */
  @Get('locations')
  async getLocations(@Query('locationUuid') locationUuid?: string) {
    const location = await this.service.findPublicLocation(locationUuid);
    return this.service.getPublicLocations(location.warehouseId);
  }
}
