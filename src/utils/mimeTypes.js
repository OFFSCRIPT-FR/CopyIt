import path from 'node:path';

export const CONTENT_TYPE_TO_EXT = {
  'text/html': '.html',
  'application/xhtml+xml': '.html',
  'text/css': '.css',
  'application/javascript': '.js',
  'text/javascript': '.js',
  'application/x-javascript': '.js',
  'application/ecmascript': '.js',
  'application/json': '.json',
  'application/ld+json': '.json',
  'application/manifest+json': '.webmanifest',
  'application/wasm': '.wasm',
  'model/gltf-binary': '.glb',
  'model/gltf+json': '.gltf',
  'image/ktx2': '.ktx2',
  'font/woff2': '.woff2',
  'application/font-woff2': '.woff2',
  'font/woff': '.woff',
  'application/font-woff': '.woff',
  'font/ttf': '.ttf',
  'application/x-font-ttf': '.ttf',
  'font/otf': '.otf',
  'application/vnd.ms-fontobject': '.eot',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'image/gif': '.gif',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/ogg': '.ogv',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/ogg': '.ogg',
  'audio/wav': '.wav',
  'application/vnd.apple.mpegurl': '.m3u8',
  'video/mp2t': '.ts',
  'text/plain': '.txt',
  'text/vtt': '.vtt'
};

export const EXT_TO_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.hdr': 'application/octet-stream',
  '.exr': 'application/octet-stream',
  '.glsl': 'text/plain; charset=utf-8',
  '.vert': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.txt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8'
};

/**
 * Extensions that are already compressed; zipping with level 0 (STORE)
 * prevents wasted CPU cycles and memory spikes during archive creation.
 */
export const BINARY_STORE_EXTENSIONS = new Set([
  '.mp4',
  '.webm',
  '.ogv',
  '.mp3',
  '.m4a',
  '.ogg',
  '.woff2',
  '.woff',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.avif',
  '.gif',
  '.glb',
  '.ktx2',
  '.zip',
  '.gz',
  '.br'
]);

const KNOWN_ASSET_EXTENSIONS = new Set(Object.keys(EXT_TO_MIME));

export function parseMimeType(contentTypeHeader = '') {
  return String(contentTypeHeader).split(';')[0].trim().toLowerCase();
}

export function inferExtension(urlPath, contentTypeHeader = '', resourceType = '') {
  const cleanPath = String(urlPath || '').split('?')[0].split('#')[0];
  const extFromUrl = path.posix.extname(cleanPath).toLowerCase();

  if (extFromUrl && KNOWN_ASSET_EXTENSIONS.has(extFromUrl)) {
    return extFromUrl;
  }

  const mime = parseMimeType(contentTypeHeader);
  if (mime && CONTENT_TYPE_TO_EXT[mime]) {
    return CONTENT_TYPE_TO_EXT[mime];
  }

  const fallbackByType = {
    document: '.html',
    stylesheet: '.css',
    script: '.js',
    font: '.woff2',
    image: '.png',
    media: '.mp4'
  };

  return fallbackByType[resourceType] || (extFromUrl && extFromUrl.length <= 8 ? extFromUrl : '.bin');
}

export function getMimeForFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return EXT_TO_MIME[ext] || 'application/octet-stream';
}

export function isTextAsset(localPath, contentTypeHeader = '') {
  const ext = path.extname(localPath).toLowerCase();
  const mime = parseMimeType(contentTypeHeader);
  return (
    ext === '.html' ||
    ext === '.css' ||
    ext === '.js' ||
    ext === '.mjs' ||
    ext === '.json' ||
    ext === '.gltf' ||
    ext === '.svg' ||
    ext === '.glsl' ||
    ext === '.vert' ||
    ext === '.frag' ||
    mime.startsWith('text/') ||
    mime.includes('javascript') ||
    mime.includes('json') ||
    mime.includes('svg')
  );
}
