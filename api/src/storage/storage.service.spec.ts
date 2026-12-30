import { S3Client } from '@aws-sdk/client-s3';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { StorageService } from './storage.service';

const env: Record<string, string> = {
  S3_ENDPOINT: 'http://localhost:9000',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  S3_BUCKET: 'bucket',
};

function setup() {
  const service = new StorageService({ getOrThrow: (name: string) => env[name] } as never);
  // Presigning is local, so only the network calls (HeadObject) are faked.
  const send = jest.spyOn((service as unknown as { s3: S3Client }).s3, 'send') as unknown as jest.Mock;
  return { service, send };
}

const notFound = () => Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
const head = (overrides = {}) => ({ ContentLength: 1000, ContentType: 'image/jpeg', ETag: '"abc"', ...overrides });

describe('StorageService.createUploadUrl', () => {
  it('signs the content type and the exact content length into the upload link', async () => {
    const { service } = setup();

    const { uploadUrl, key } = await service.createUploadUrl('photos', 'user-1', 'image/png', 1234);

    expect(key).toMatch(/^photos\/user-1\/[0-9a-f-]{36}\.png$/);
    const signed = new URL(uploadUrl).searchParams.get('X-Amz-SignedHeaders')!.split(';');
    expect(signed).toEqual(expect.arrayContaining(['content-type', 'content-length']));
  });
});

describe('StorageService.assertImageUploaded', () => {
  it('returns the ETag of an image of an allowed type within 5 MB', async () => {
    const { service, send } = setup();
    send.mockResolvedValue(head());
    await expect(service.assertImageUploaded('photos/u/x.jpg')).resolves.toBe('"abc"');
  });

  it('answers 400 when the object does not exist', async () => {
    const { service, send } = setup();
    send.mockRejectedValue(notFound());
    await expect(service.assertImageUploaded('photos/u/x.jpg')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers 5xx, not 400, when storage itself fails', async () => {
    const { service, send } = setup();
    send.mockRejectedValue(Object.assign(new Error('boom'), { name: 'InternalError', $metadata: { httpStatusCode: 500 } }));
    await expect(service.assertImageUploaded('photos/u/x.jpg')).rejects.toBeInstanceOf(ServiceUnavailableException);

    send.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(service.assertImageUploaded('photos/u/x.jpg')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('answers 400 for a file over 5 MB', async () => {
    const { service, send } = setup();
    send.mockResolvedValue(head({ ContentLength: 5 * 1024 * 1024 + 1 }));
    await expect(service.assertImageUploaded('photos/u/x.jpg')).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(['text/html', 'image/gif', 'application/octet-stream', undefined])('answers 400 for stored content type %p', async (type) => {
    const { service, send } = setup();
    send.mockResolvedValue(head({ ContentType: type }));
    await expect(service.assertImageUploaded('photos/u/x.jpg')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('StorageService.createAdminViewUrl', () => {
  it('returns a link that expires in 60 seconds when the file is still the one that was attached', async () => {
    const { service, send } = setup();
    send.mockResolvedValue(head());

    const url = await service.createAdminViewUrl('ids/u/x.jpg', '"abc"');

    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('60');
    expect(new URL(url).searchParams.get('response-cache-control')).toBe('no-store');
  });

  it('answers 409 when the file changed or is gone', async () => {
    const { service, send } = setup();
    send.mockResolvedValue(head({ ETag: '"different"' }));
    await expect(service.createAdminViewUrl('ids/u/x.jpg', '"abc"')).rejects.toMatchObject({ status: 409, message: 'Image changed, ask user to re-upload' });

    send.mockRejectedValue(notFound());
    await expect(service.createAdminViewUrl('ids/u/x.jpg', '"abc"')).rejects.toMatchObject({ status: 409 });
  });

  it('answers 503 when storage is down', async () => {
    const { service, send } = setup();
    send.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(service.createAdminViewUrl('ids/u/x.jpg', '"abc"')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('StorageService.assertImageUnchanged', () => {
  it('passes when the stored file still has the attached ETag', async () => {
    const { service, send } = setup();
    send.mockResolvedValue(head());
    await expect(service.assertImageUnchanged('ids/u/x.jpg', '"abc"')).resolves.toBeUndefined();
  });

  it('answers 409 when the file changed, has no recorded ETag, or is gone; 503 when storage is down', async () => {
    const { service, send } = setup();
    send.mockResolvedValue(head({ ETag: '"different"' }));
    await expect(service.assertImageUnchanged('ids/u/x.jpg', '"abc"')).rejects.toMatchObject({ status: 409, message: 'Image changed, ask user to re-upload' });
    await expect(service.assertImageUnchanged('ids/u/x.jpg', null)).rejects.toMatchObject({ status: 409 });

    send.mockRejectedValue(notFound());
    await expect(service.assertImageUnchanged('ids/u/x.jpg', '"abc"')).rejects.toMatchObject({ status: 409 });

    send.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(service.assertImageUnchanged('ids/u/x.jpg', '"abc"')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('StorageService.deleteUserFiles', () => {
  it('lists and deletes everything under photos/, ids/, selfies/ and albums/ of the user', async () => {
    const { service, send } = setup();
    send.mockImplementation((command: { constructor: { name: string }; input: { Prefix?: string } }) =>
      Promise.resolve(command.constructor.name === 'ListObjectsV2Command' ? { Contents: [{ Key: `${command.input.Prefix}a.jpg` }] } : {}),
    );

    await service.deleteUserFiles('user-1');

    const listed = send.mock.calls.filter(([c]) => c.constructor.name === 'ListObjectsV2Command').map(([c]) => c.input.Prefix);
    const deleted = send.mock.calls.filter(([c]) => c.constructor.name === 'DeleteObjectsCommand').flatMap(([c]) => c.input.Delete.Objects.map((o: { Key: string }) => o.Key));
    expect(listed).toEqual(['photos/user-1/', 'ids/user-1/', 'selfies/user-1/', 'albums/user-1/']);
    expect(deleted).toEqual(['photos/user-1/a.jpg', 'ids/user-1/a.jpg', 'selfies/user-1/a.jpg', 'albums/user-1/a.jpg']);
  });

  it('keeps going with the other folders when one fails, and never throws', async () => {
    const { service, send } = setup();
    send.mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ Contents: [] });
    await expect(service.deleteUserFiles('user-1')).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(4);
  });
});

describe('StorageService.deleteFile', () => {
  it('deletes the one key, and never throws when storage fails', async () => {
    const { service, send } = setup();
    send.mockResolvedValue({});
    await service.deleteFile('albums/u/a.jpg');
    expect(send.mock.calls[0][0].input.Delete.Objects).toEqual([{ Key: 'albums/u/a.jpg' }]);

    send.mockRejectedValue(new Error('boom'));
    await expect(service.deleteFile('albums/u/a.jpg')).resolves.toBeUndefined();
  });
});

describe('StorageService.createViewUrl', () => {
  it('returns null for a missing key without calling storage', async () => {
    const { service, send } = setup();
    await expect(service.createViewUrl(null, '"abc"')).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('returns a link that forces the verified image content type', async () => {
    const { service, send } = setup();
    send.mockResolvedValue(head({ ContentType: 'image/png' }));

    const url = await service.createViewUrl('photos/u/x.png', '"abc"');

    expect(new URL(url!).searchParams.get('response-content-type')).toBe('image/png');
  });

  it('returns null when the file was replaced after it was attached (ETag changed)', async () => {
    const { service, send } = setup();
    send.mockResolvedValue(head({ ETag: '"different"' }));
    await expect(service.createViewUrl('photos/u/x.jpg', '"abc"')).resolves.toBeNull();
  });

  it('returns null when the file is missing or has no stored ETag', async () => {
    const { service, send } = setup();
    send.mockRejectedValue(notFound());
    await expect(service.createViewUrl('photos/u/x.jpg', '"abc"')).resolves.toBeNull();

    send.mockResolvedValue(head());
    await expect(service.createViewUrl('photos/u/x.jpg', null)).resolves.toBeNull();
  });

  it('returns null rather than failing the whole profile when storage is down', async () => {
    const { service, send } = setup();
    send.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(service.createViewUrl('photos/u/x.jpg', '"abc"')).resolves.toBeNull();
  });
});
