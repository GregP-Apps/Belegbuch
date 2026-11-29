import { describe, expect, test } from 'vitest';
import { errorCodeOf, mapError } from './supabaseErrors';

describe('mapError', () => {
  test.each([
    [{ code: 'BB403', message: 'forbidden: x' }, 'forbidden'],
    [{ code: 'BB404', message: 'not_found: x' }, 'not_found'],
    [{ code: 'BB422', message: 'invalid: x' }, 'invalid'],
    [{ code: '42501', message: 'new row violates row-level security policy for table "payers"' }, 'forbidden'],
    [{ code: '42501', message: 'permission denied for function create_receipt' }, 'forbidden'],
    [{ code: 'PGRST301', message: 'JWT expired' }, 'forbidden'],
    [{ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, 'not_found'],
    [{ code: '23503', message: 'insert or update violates foreign key constraint' }, 'invalid'],
    [{ code: '23514', message: 'violates check constraint' }, 'invalid'],
    [{ code: '23505', message: 'duplicate key' }, 'invalid'],
    [{ code: '22P02', message: 'invalid input syntax for type uuid' }, 'invalid'],
    [{ code: '22008', message: 'date/time field value out of range' }, 'invalid'],
  ])('database error %j -> %s', (err, expected) => {
    expect(mapError(err).message).toBe(expected);
  });

  test.each([
    [{ name: 'StorageApiError', status: 400, statusCode: '404', message: 'Object not found' }, 'not_found'],
    [{ name: 'StorageApiError', status: 404, statusCode: '404', code: 'NoSuchKey', message: 'x' }, 'not_found'],
    [{ name: 'StorageApiError', status: 400, statusCode: '403', message: 'new row violates row-level security policy' }, 'forbidden'],
    [{ name: 'StorageApiError', status: 401, statusCode: '401', message: 'Unauthorized' }, 'forbidden'],
    [{ name: 'StorageApiError', status: 403, statusCode: '403', code: 'AccessDenied', message: 'x' }, 'forbidden'],
  ])('storage error %j -> %s', (err, expected) => {
    expect(mapError(err).message).toBe(expected);
  });

  test('plain messages from our own functions are understood when the code is missing', () => {
    expect(mapError({ message: 'forbidden: only an admin checks receipts' }).message).toBe('forbidden');
    expect(mapError({ message: 'not_found: no such receipt' }).message).toBe('not_found');
    expect(mapError({ message: 'invalid: status' }).message).toBe('invalid');
  });

  test.each([
    [new TypeError('Failed to fetch')],
    [{ code: '57014', message: 'canceling statement due to statement timeout' }],
    [{ code: 'PGRST202', message: 'Could not find the function' }],
    [{ status: 500, message: 'Internal Server Error' }],
    [{ status: 0, message: 'AuthRetryableFetchError' }],
    ['a string'],
    [null],
    [undefined],
  ])('anything else becomes network: %j', (err) => {
    expect(mapError(err).message).toBe('network');
    expect(errorCodeOf(err)).toBeNull();
  });

  test('the original error is kept as cause', () => {
    const original = { code: 'BB403' };
    expect(mapError(original).cause).toBe(original);
  });
});
