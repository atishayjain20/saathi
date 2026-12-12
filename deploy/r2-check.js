// Go-live check for the signed upload headers (docs section 8), using the API's own StorageService and the real
// storage settings. Run on the VM:   docker compose --env-file .env.production --env-file .deployed.env \
//   -f docker-compose.prod.yml exec -T api node - < r2-check.js
// It writes one 1 KB test file under photos/r2-check/ and deletes it again. Exit code 0 = every check passed.
const { StorageService } = require('/app/dist/storage/storage.service.js');

const storage = new StorageService({ getOrThrow: (key) => process.env[key] });
const origin = process.env.WEB_ORIGIN;
const bytes = (n) => Buffer.alloc(n, 7);
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
};

async function main() {
  const { uploadUrl, key } = await storage.createUploadUrl('photos', 'r2-check', 'image/png', 1024);

  const preflight = await fetch(uploadUrl, {
    method: 'OPTIONS',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' },
  });
  check('CORS preflight from the website origin', preflight.ok && preflight.headers.get('access-control-allow-origin') === origin,
    `status ${preflight.status}, allow-origin ${preflight.headers.get('access-control-allow-origin')}`);

  const wrongType = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', Origin: origin }, body: bytes(1024) });
  check('PUT with another content type is rejected', wrongType.status === 403, `status ${wrongType.status}`);

  const wrongSize = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png', Origin: origin }, body: bytes(2048) });
  check('PUT with another size is rejected', wrongSize.status === 403, `status ${wrongSize.status}`);

  const good = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png', Origin: origin }, body: bytes(1024) });
  check('PUT with the signed type and size works', good.ok, `status ${good.status}`);
  check('Response carries the allowed origin', good.headers.get('access-control-allow-origin') === origin,
    `allow-origin ${good.headers.get('access-control-allow-origin')}`);

  const etag = await storage.assertImageUploaded(key);
  const viewUrl = await storage.createViewUrl(key, etag);
  const view = viewUrl ? await fetch(viewUrl) : null;
  check('Signed view link returns the file', view?.ok && (await view.arrayBuffer()).byteLength === 1024, `status ${view?.status}`);
}

main()
  .catch((error) => check('Unexpected error', false, String(error)))
  .finally(async () => {
    await storage.deleteUserFiles('r2-check');
    console.log(failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`);
    process.exit(failed === 0 ? 0 : 1);
  });
