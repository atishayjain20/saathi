import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ApproveDto, AuditLogQueryDto, BanDto, BannedUsersQueryDto, RejectDto, ResolveReportDto, ResolveReviewDto, VerificationsQueryDto } from './dto';
import { CreateReportDto } from '../reports/dto';

async function errorsFor<T extends object>(cls: new () => T, body: object) {
  const errors = await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property).sort();
}

const SEEN = '2026-12-11T09:30:00.123Z';

describe('RejectDto and BanDto reasons', () => {
  it.each([
    ['RejectDto', RejectDto, { seenUpdatedAt: SEEN }],
    ['BanDto', BanDto, {}],
  ])('%s needs 3 to 300 characters after trimming', async (_name, cls, extra) => {
    const body = (reason?: string) => ({ reason, ...extra });
    expect(await errorsFor(cls, body('abc'))).toEqual([]);
    expect(await errorsFor(cls, body('a'.repeat(300)))).toEqual([]);
    expect(await errorsFor(cls, body('ab'))).toEqual(['reason']);
    expect(await errorsFor(cls, body(' ab '))).toEqual(['reason']);
    expect(await errorsFor(cls, body('a'.repeat(301)))).toEqual(['reason']);
    expect(await errorsFor(cls, body())).toEqual(['reason']);
  });
});

describe('seenUpdatedAt on approve and reject', () => {
  it('is required and must be a full ISO timestamp', async () => {
    expect(await errorsFor(ApproveDto, { seenUpdatedAt: SEEN })).toEqual([]);
    expect(await errorsFor(ApproveDto, {})).toEqual(['seenUpdatedAt']);
    expect(await errorsFor(ApproveDto, { seenUpdatedAt: 'yesterday' })).toEqual(['seenUpdatedAt']);
    expect(await errorsFor(RejectDto, { reason: 'blurry photo' })).toEqual(['seenUpdatedAt']);
  });
});

describe('BannedUsersQueryDto', () => {
  it('only banned=true is supported', async () => {
    expect(await errorsFor(BannedUsersQueryDto, { banned: 'true' })).toEqual([]);
    expect(await errorsFor(BannedUsersQueryDto, { banned: 'false' })).toEqual(['banned']);
    expect(await errorsFor(BannedUsersQueryDto, {})).toEqual(['banned']);
  });
});

describe('ResolveReportDto', () => {
  it('accepts DISMISS or BAN with an optional note of up to 500 characters', async () => {
    expect(await errorsFor(ResolveReportDto, { action: 'DISMISS' })).toEqual([]);
    expect(await errorsFor(ResolveReportDto, { action: 'BAN', note: 'n'.repeat(500) })).toEqual([]);
    expect(await errorsFor(ResolveReportDto, { action: 'BAN', note: 'n'.repeat(501) })).toEqual(['note']);
    expect(await errorsFor(ResolveReportDto, { action: 'DELETE' })).toEqual(['action']);
  });
});

describe('ResolveReviewDto', () => {
  it('accepts KEEP, HIDE or BAN with an optional note of up to 500 characters', async () => {
    for (const action of ['KEEP', 'HIDE', 'BAN']) expect(await errorsFor(ResolveReviewDto, { action })).toEqual([]);
    expect(await errorsFor(ResolveReviewDto, { action: 'HIDE', note: 'n'.repeat(500) })).toEqual([]);
    expect(await errorsFor(ResolveReviewDto, { action: 'HIDE', note: 'n'.repeat(501) })).toEqual(['note']);
    expect(await errorsFor(ResolveReviewDto, { action: 'DISMISS' })).toEqual(['action']);
    expect(await errorsFor(ResolveReviewDto, {})).toEqual(['action']);
  });
});

describe('query DTOs', () => {
  it('verification status is PENDING, APPROVED or REJECTED', async () => {
    expect(await errorsFor(VerificationsQueryDto, {})).toEqual([]);
    expect(await errorsFor(VerificationsQueryDto, { status: 'REJECTED' })).toEqual([]);
    expect(await errorsFor(VerificationsQueryDto, { status: 'NONE' })).toEqual(['status']);
  });

  it('audit log limit is a number from 1 to 500 and defaults to 100', async () => {
    expect(plainToInstance(AuditLogQueryDto, {}).limit).toBe(100);
    expect(await errorsFor(AuditLogQueryDto, { limit: '250' })).toEqual([]);
    expect(await errorsFor(AuditLogQueryDto, { limit: '0' })).toEqual(['limit']);
    expect(await errorsFor(AuditLogQueryDto, { limit: '501' })).toEqual(['limit']);
  });
});

describe('CreateReportDto', () => {
  const valid = { reportedUserId: '5b8f7d8e-9d52-4c0b-9a37-2f1d3f0a1b11', reason: 'HARASSMENT', details: 'text' };

  it('accepts a valid report; details are optional and capped at 1000 characters', async () => {
    expect(await errorsFor(CreateReportDto, valid)).toEqual([]);
    expect(await errorsFor(CreateReportDto, { ...valid, details: undefined })).toEqual([]);
    expect(await errorsFor(CreateReportDto, { ...valid, details: 'd'.repeat(1001) })).toEqual(['details']);
  });

  it('rejects an unknown reason and a malformed user id', async () => {
    expect(await errorsFor(CreateReportDto, { ...valid, reason: 'RUDE' })).toEqual(['reason']);
    expect(await errorsFor(CreateReportDto, { ...valid, reportedUserId: 'abc' })).toEqual(['reportedUserId']);
  });
});
