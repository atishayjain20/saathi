import { applyDecorators } from '@nestjs/common';
import { IsISO8601, Matches, ValidateIf } from 'class-validator';

// Absent fields are skipped; an explicit null is still a validation error (it would erase data).
export const Optional = () => ValidateIf((_object, value) => value !== undefined);

export const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

// A real calendar date written as YYYY-MM-DD.
export const IsDateOnly = () =>
  applyDecorators(
    Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'must be a date like 2027-01-30' }),
    IsISO8601({ strict: true }),
  );
