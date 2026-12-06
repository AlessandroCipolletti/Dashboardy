<?php
declare(strict_types=1);

use function Filevora\Http\createFilesHandler;
use function Filevora\createFiles;
use Psr\Http\Message\ServerRequestInterface;

require __DIR__ . '/bootstrap.php';

function files(): Filevora\Server\FileService
{
    static $files = null;
    if ($files instanceof Filevora\Server\FileService) {
        return $files;
    }
    // Filevora 0.5.1+ requires FILEVORA_DATABASE_URL, REDIS_URL, and S3 in the env map.
    $files = createFiles([], files_env());
    return $files;
}

createFilesHandler([
    'files' => files(),
    'basePath' => '/api/files',
    'health' => true,
    'authenticate' => static function (ServerRequestInterface $request): ?array {
        $id = strtolower($request->getHeaderLine('x-client-id'));
        if (preg_match('/^[0-9a-f-]{36}$/', $id) !== 1) {
            return null;
        }
        return ['id' => $id, 'tenantId' => $id];
    },
    'authorize' => static fn (array $args): bool => true,
    'policy' => static fn (ServerRequestInterface $request): array => [
        'allowedMimeTypes' => ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'],
    ],
])->serveGlobals();
