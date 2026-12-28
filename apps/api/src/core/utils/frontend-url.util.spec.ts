import { buildFrontendUrl } from './frontend-url.util';

describe('buildFrontendUrl', () => {
  it.each([
    ['https://wms.example', 'https://wms.example/x?id=1'],
    ['https://wms.example/', 'https://wms.example/x?id=1'],
    ['http://localhost:3001', 'http://localhost:3001/x?id=1'],
    ['https://example.com/wms/', 'https://example.com/wms/x?id=1'],
  ])('builds a link from %s', (base, expected) => {
    expect(buildFrontendUrl(base, '/x?id=1')).toBe(expected);
  });

  it.each([
    undefined,
    '',
    'wms.example',
    '"https://wms.example"',
    'https://wms.example      - PORT=3002',
  ])('rejects %s', (base) => {
    expect(() => buildFrontendUrl(base, '/x')).toThrow('FRONTEND_URL');
  });
});
