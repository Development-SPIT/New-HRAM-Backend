import {
  Body,
  Controller,
  INestApplication,
  Post,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { TrimTitlesPipe } from './trim-titles-pipe';

@Controller()
class EchoController {
  @Post('json')
  json(@Body() body: any) {
    return body;
  }

  @Post('field')
  field(@Body('branch_name') branchName: string) {
    return { branchName };
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  upload(@Body() _body: any, @Req() req: any) {
    return { ...req.body };
  }
}

describe('TrimTitlesPipe', () => {
  let app: INestApplication;
  const post = (path: string) => request(app.getHttpServer()).post(path);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [EchoController],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new TrimTitlesPipe());
    await app.init();
  });
  afterAll(() => app.close());

  it('trims names and titles, keeping inner spaces', async () => {
    const res = await post('/json').send({
      branch_name: '  Pune  Head Office  ',
      departmentName: '\tFinance ',
      subject: ' Printer issue ',
    });
    expect(res.body).toEqual({
      branch_name: 'Pune  Head Office',
      departmentName: 'Finance',
      subject: 'Printer issue',
    });
  });

  it('trims import rows and nested objects', async () => {
    const res = await post('/json').send({
      rows: [{ 'Branch Name': ' Pune ', vendor_middle_name: '  ' }],
    });
    expect(res.body.rows).toEqual([
      { 'Branch Name': 'Pune', vendor_middle_name: '' },
    ]);
  });

  it('leaves other fields, filters and stored references alone', async () => {
    const body = {
      password: ' secret ',
      description: ' note ',
      original_project_name: 'Alpha ',
      fileName: 'a .pdf ',
      branch_name_filter: ['Pune '],
      branch_name: 5,
    };
    const res = await post('/json').send(body);
    expect(res.body).toEqual(body);
  });

  it('trims a single @Body field and multipart forms', async () => {
    const field = await post('/field').send({ branch_name: ' Pune ' });
    expect(field.body).toEqual({ branchName: 'Pune' });

    const upload = await post('/upload')
      .field('asset_item_name', '  Laptop ')
      .attach('file', Buffer.from('x'), 'a.txt');
    expect(upload.body).toEqual({ asset_item_name: 'Laptop' });
  });

  it('rejects a name made only of spaces', async () => {
    const res = await post('/json').send({ branch_name: '   ' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Branch name cannot be blank.');
    expect((await post('/json').send({ middle_name: '  ' })).body).toEqual({
      middle_name: '',
    });
  });
});
