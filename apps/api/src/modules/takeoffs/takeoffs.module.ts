import { Module } from '@nestjs/common';
import { MeasurementsModule } from '../measurements/measurements.module.js';
import { TakeoffsController } from './takeoffs.controller.js';
import { TakeoffsService } from './takeoffs.service.js';

@Module({ imports: [MeasurementsModule], controllers: [TakeoffsController], providers: [TakeoffsService] })
export class TakeoffsModule {}
