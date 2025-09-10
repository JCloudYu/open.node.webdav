import * as http from 'http';
import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import * as path from 'path';
import * as url from 'url';

const runtimeEnv = process.env;

interface WebDAVRequest extends http.IncomingMessage {
	parsedUrl?: url.UrlWithParsedQuery;
	url?: string;
	method?: string;
	headers: http.IncomingHttpHeaders & {
		destination?: string;
	};
}

interface WebDAVResponse extends http.ServerResponse {
	send?: (statusCode: number, body?: string) => void;
}

class WebDAVServer {
	private port: number;
	private host: string;
	private rootPath: string;
	private readonly users: Record<string, string> = {
		'user': 'pass', // 你可以自行新增多組帳密
	};

	constructor(port: number = 3000, host: string = '0.0.0.0', rootPath: string = '.') {
		this.port = port;
		this.host = host;
		this.rootPath = path.resolve(rootPath);
	}

	start(): void {
		const server = http.createServer((req: WebDAVRequest, res: WebDAVResponse) => {
			this.handleRequest(req, res);
		});

		server.listen(this.port, this.host, () => {
			const displayHost = this.host === '0.0.0.0' ? 'localhost' : this.host;
			console.log(`WebDAV 伺服器已啟動在 http://${displayHost}:${this.port}`);
			console.log(`監聽地址: ${this.host}:${this.port}`);
			console.log(`根目錄: ${this.rootPath}`);
		});
	}

	private async handleRequest(req: WebDAVRequest, res: WebDAVResponse): Promise<void> {
		// --- Basic Auth 檢查 ---
		const auth = req.headers['authorization'];
		if (!auth || !auth.startsWith('Basic ')) {
			res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="WebDAV"' });
			res.end('Authentication required');
			return;
		}
		// 解析帳密
		const base64 = auth.replace(/^Basic\s+/, '');
		let userpass = Buffer.from(base64, 'base64').toString();
		const idx = userpass.indexOf(':');
		if (idx === -1) {
			res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="WebDAV"' });
			res.end('Invalid authentication');
			return;
		}
		const username = userpass.slice(0, idx);
		const password = userpass.slice(idx + 1);
		if (!this.users[username] || this.users[username] !== password) {
			res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="WebDAV"' });
			res.end('Invalid credentials');
			return;
		}

		req.parsedUrl = url.parse(req.url || '/', true);
		const requestPath = decodeURIComponent(req.parsedUrl.pathname || '/');
		const fullPath = path.join(this.rootPath, requestPath);

		console.log(`收到請求: ${req.method} ${requestPath}`);
		console.log(`請求標頭:`, {
			depth: req.headers.depth,
			'content-type': req.headers['content-type'],
			'user-agent': req.headers['user-agent']
		});

		// 設定 CORS 標頭
		res.setHeader('Access-Control-Allow-Origin', '*');
		res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PROPFIND, MKCOL, COPY, MOVE, OPTIONS');
		res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Depth, Authorization, X-Requested-With, Cache-Control, Overwrite, Destination');
		res.setHeader('Access-Control-Expose-Headers', 'DAV, Content-Length, Allow, MS-Author-Via');

		// 處理 OPTIONS 請求
		if (req.method === 'OPTIONS') {
			res.writeHead(200, {
				'DAV': '1,2',
				'Allow': 'GET, POST, PUT, DELETE, PROPFIND, MKCOL, COPY, MOVE, OPTIONS',
				'MS-Author-Via': 'DAV'
			});
			res.end();
			return;
		}

		try {
			switch (req.method) {
				case 'GET':
					await this.handleGet(req, res, fullPath);
					break;
				case 'PUT':
					await this.handlePut(req, res, fullPath);
					break;
				case 'DELETE':
					await this.handleDelete(req, res, fullPath);
					break;
				case 'PROPFIND':
					await this.handlePropfind(req, res, fullPath);
					break;
				case 'MKCOL':
					await this.handleMkcol(req, res, fullPath);
					break;
				case 'COPY':
					await this.handleCopy(req, res, fullPath);
					break;
				case 'MOVE':
					await this.handleMove(req, res, fullPath);
					break;
				default:
					res.writeHead(405, { 'Content-Type': 'text/plain' });
					res.end('Method Not Allowed');
			}
		} catch (error) {
			console.error('處理請求時發生錯誤:', error);
			res.writeHead(500, { 'Content-Type': 'text/plain' });
			res.end('Internal Server Error');
		}
	}

	private async handleGet(req: WebDAVRequest, res: WebDAVResponse, fullPath: string): Promise<void> {
		try {
			const stat = await fs.stat(fullPath);

			if (stat.isDirectory()) {
				// 列出目錄內容
				const files = await fs.readdir(fullPath);
				const html = await this.generateDirectoryListing(fullPath, files);
				res.writeHead(200, {
					'Content-Type': 'text/html; charset=utf-8',
					'DAV': '1,2'
				});
				res.end(html);
			} else {
				// 傳送檔案
				const stream = fsSync.createReadStream(fullPath);
				res.writeHead(200, {
					'Content-Type': this.getMimeType(fullPath),
					'Content-Length': stat.size.toString(),
					'Last-Modified': stat.mtime.toUTCString(),
					'DAV': '1,2'
				});
				stream.pipe(res);
			}
		} catch (error: any) {
			if (error.code === 'ENOENT') {
				res.writeHead(404, { 'Content-Type': 'text/plain' });
				res.end('Not Found');
			} else {
				console.error('GET 請求錯誤:', error);
				res.writeHead(500, { 'Content-Type': 'text/plain' });
				res.end('Internal Server Error');
			}
		}
	}

	private async handlePut(req: WebDAVRequest, res: WebDAVResponse, fullPath: string): Promise<void> {
		const dir = path.dirname(fullPath);

		try {
			await fs.access(dir);
		} catch {
			await fs.mkdir(dir, { recursive: true });
		}

		const writeStream = fsSync.createWriteStream(fullPath);

		// 處理請求串流錯誤
		req.on('error', (error: any) => {
			console.error('請求串流錯誤:', error);
			writeStream.destroy();
			if (!res.headersSent) {
				res.writeHead(500, { 'Content-Type': 'text/plain' });
				res.end('Internal Server Error');
			}
		});

		req.pipe(writeStream);

		writeStream.on('finish', () => {
			console.log(`檔案上傳完成: ${fullPath}`);
			if (!res.headersSent) {
				res.writeHead(201);
				res.end();
			}
		});

		writeStream.on('error', (error: any) => {
			console.error('寫入檔案時發生錯誤:', error);
			if (!res.headersSent) {
				res.writeHead(500, { 'Content-Type': 'text/plain' });
				res.end('Internal Server Error');
			}
		});
	}

	private async handleDelete(req: WebDAVRequest, res: WebDAVResponse, fullPath: string): Promise<void> {
		try {
			const stat = await fs.stat(fullPath);
			if (stat.isDirectory()) {
				await fs.rmdir(fullPath, { recursive: true });
			} else {
				await fs.unlink(fullPath);
			}
			res.writeHead(204);
			res.end();
		} catch (error: any) {
			if (error.code === 'ENOENT') {
				res.writeHead(404, { 'Content-Type': 'text/plain' });
				res.end('Not Found');
			} else {
				console.error('刪除時發生錯誤:', error);
				res.writeHead(500, { 'Content-Type': 'text/plain' });
				res.end('Internal Server Error');
			}
		}
	}

	private async handlePropfind(req: WebDAVRequest, res: WebDAVResponse, fullPath: string): Promise<void> {
		try {
			const stat = await fs.stat(fullPath);
			const depth = req.headers.depth || '0';
			const relativePath = path.relative(this.rootPath, fullPath).replace(/\\/g, '/');

			console.log(`PROPFIND 請求: ${relativePath}, Depth: ${depth}, 是目錄: ${stat.isDirectory()}`);

			let xml: string;
			if ((depth === '1' || depth === 'infinity') && stat.isDirectory()) {
				// 深度為 1 或無限的請求，需要包含子項目
				console.log(`生成包含子項目的回應 for: ${relativePath}`);
				xml = await this.generatePropfindResponseWithChildren(fullPath, stat);
				console.log(`回應長度: ${xml.length} 字元`);
			} else {
				// 深度為 0 的請求，只返回當前項目
				console.log(`生成單一項目回應 for: ${relativePath}`);
				xml = this.generatePropfindResponse(fullPath, stat);
			}

			// 調試：輸出完整的 XML 內容
			console.log(`完整 XML 回應:`);
			console.log(xml);

			res.writeHead(207, {
				'Content-Type': 'application/xml; charset=utf-8',
				'DAV': '1,2',
				'Content-Length': Buffer.byteLength(xml, 'utf8').toString(),
				'Cache-Control': 'no-cache'
			});
			res.end(xml);
		} catch (error: any) {
			if (error.code === 'ENOENT') {
				// 如果請求的資源不存在，返回 404
				console.log(`檔案不存在: ${fullPath}`);
				res.writeHead(404, { 'Content-Type': 'text/plain' });
				res.end('Not Found');
			} else {
				console.error('PROPFIND 錯誤:', error);
				res.writeHead(500, { 'Content-Type': 'text/plain' });
				res.end('Internal Server Error');
			}
		}
	}

	private async handleMkcol(req: WebDAVRequest, res: WebDAVResponse, fullPath: string): Promise<void> {
		try {
			await fs.access(fullPath);
			res.writeHead(405, { 'Content-Type': 'text/plain' });
			res.end('Method Not Allowed');
			return;
		} catch {
			// 檔案不存在，可以建立目錄
		}

		try {
			await fs.mkdir(fullPath, { recursive: true });
			res.writeHead(201);
			res.end();
		} catch (error: any) {
			console.error('建立目錄時發生錯誤:', error);
			res.writeHead(500, { 'Content-Type': 'text/plain' });
			res.end('Internal Server Error');
		}
	}

	private async handleCopy(req: WebDAVRequest, res: WebDAVResponse, fullPath: string): Promise<void> {
		const destination = req.headers.destination;
		if (!destination) {
			res.writeHead(400, { 'Content-Type': 'text/plain' });
			res.end('Bad Request');
			return;
		}

		// 解析目標 URL
		const destUrl = new URL(destination);
		const destPath = path.join(this.rootPath, decodeURIComponent(destUrl.pathname));

		try {
			// 確保目標目錄存在
			const destDir = path.dirname(destPath);
			try {
				await fs.access(destDir);
			} catch {
				await fs.mkdir(destDir, { recursive: true });
			}

			await fs.copyFile(fullPath, destPath);
			res.writeHead(201);
			res.end();
		} catch (error: any) {
			console.error('複製檔案時發生錯誤:', error);
			res.writeHead(500, { 'Content-Type': 'text/plain' });
			res.end('Internal Server Error');
		}
	}

	private async handleMove(req: WebDAVRequest, res: WebDAVResponse, fullPath: string): Promise<void> {
		const destination = req.headers.destination;
		if (!destination) {
			res.writeHead(400, { 'Content-Type': 'text/plain' });
			res.end('Bad Request');
			return;
		}

		// 解析目標 URL
		const destUrl = new URL(destination);
		const destPath = path.join(this.rootPath, decodeURIComponent(destUrl.pathname));

		try {
			// 確保目標目錄存在
			const destDir = path.dirname(destPath);
			try {
				await fs.access(destDir);
			} catch {
				await fs.mkdir(destDir, { recursive: true });
			}

			await fs.rename(fullPath, destPath);
			res.writeHead(201);
			res.end();
		} catch (error: any) {
			console.error('移動檔案時發生錯誤:', error);
			res.writeHead(500, { 'Content-Type': 'text/plain' });
			res.end('Internal Server Error');
		}
	}

	private async generateDirectoryListing(dirPath: string, files: string[]): Promise<string> {
		const relativePath = path.relative(this.rootPath, dirPath);
		const parentPath = relativePath === '.' ? '' : path.dirname(relativePath);

		let html = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>目錄列表 - ${relativePath}</title>
    <style>
        body { font-family: Arial, sans-serif; margin: 20px; }
        .header { background: #f0f0f0; padding: 10px; margin-bottom: 20px; }
        .file-list { list-style: none; padding: 0; }
        .file-item { padding: 8px; border-bottom: 1px solid #eee; }
        .file-item:hover { background: #f9f9f9; }
        .folder { color: #2c5aa0; font-weight: bold; }
        .file { color: #333; }
        .size { color: #666; font-size: 0.9em; }
        .date { color: #666; font-size: 0.9em; }
    </style>
</head>
<body>
    <div class="header">
        <h2>📁 ${relativePath || '根目錄'}</h2>
        ${parentPath ? `<a href="/${parentPath}">⬆️ 上一層</a>` : ''}
    </div>
    <ul class="file-list">
    `;

		// 添加目錄項目
		for (const file of files) {
			const filePath = path.join(dirPath, file);
			const stat = await fs.stat(filePath);
			const relativeFilePath = path.join(relativePath, file).replace(/\\/g, '/');

			if (stat.isDirectory()) {
				html += `
        <li class="file-item">
            <a href="/${relativeFilePath}" class="folder">📁 ${file}/</a>
            <span class="date">${stat.mtime.toLocaleString()}</span>
        </li>`;
			} else {
				html += `
        <li class="file-item">
            <a href="/${relativeFilePath}" class="file">📄 ${file}</a>
            <span class="size">${this.formatFileSize(stat.size)}</span>
            <span class="date">${stat.mtime.toLocaleString()}</span>
        </li>`;
			}
		}

		html += `
    </ul>
</body>
</html>`;

		return html;
	}

	private generatePropfindResponse(filePath: string, stat: any): string {
		const relativePath = path.relative(this.rootPath, filePath).replace(/\\/g, '/');
		const isDirectory = stat.isDirectory();
		// 目錄一定以 / 結尾
		const href = relativePath === '.' ? '/' : encodeURI(`/${relativePath}${isDirectory ? '/' : ''}`);
		// 轉義 XML 特殊字元
		const escapedDisplayName = path.basename(filePath)
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;')
			.replace(/'/g, '&apos;');
		return `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
    <D:response>
        <D:href>${href}</D:href>
        <D:propstat>
            <D:prop>
                <D:resourcetype>
                    ${isDirectory ? '<D:collection/>' : ''}
                </D:resourcetype>
                <D:getcontentlength>${isDirectory ? '0' : stat.size}</D:getcontentlength>
                <D:getlastmodified>${stat.mtime.toUTCString()}</D:getlastmodified>
                <D:creationdate>${stat.birthtime.toUTCString()}</D:creationdate>
                <D:getetag>"${stat.ino}-${stat.mtime.getTime()}"</D:getetag>
                <D:displayname>${escapedDisplayName}</D:displayname>
            </D:prop>
            <D:status>HTTP/1.1 200 OK</D:status>
        </D:propstat>
    </D:response>
</D:multistatus>`;
	}

	private async generatePropfindResponseWithChildren(dirPath: string, stat: any): Promise<string> {
		const relativePath = path.relative(this.rootPath, dirPath).replace(/\\/g, '/');
		const isDirectory = stat.isDirectory();
		// 目錄一定以 / 結尾
		const href = relativePath === '.' ? '/' : encodeURI(`/${relativePath}${isDirectory ? '/' : ''}`);
		// 轉義 XML 特殊字元
		const escapedDisplayName = path.basename(dirPath)
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;')
			.replace(/'/g, '&apos;');
		let xml = `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
    <D:response>
        <D:href>${href}</D:href>
        <D:propstat>
            <D:prop>
                <D:resourcetype>
                    <D:collection/>
                </D:resourcetype>
                <D:getcontentlength>0</D:getcontentlength>
                <D:getlastmodified>${stat.mtime.toUTCString()}</D:getlastmodified>
                <D:displayname>${escapedDisplayName}</D:displayname>
            </D:prop>
            <D:status>HTTP/1.1 200 OK</D:status>
        </D:propstat>
    </D:response>`;
		// 添加子項目
		const childrenXml = await this.generateChildrenXml(dirPath);
		xml += childrenXml;
		xml += `\n</D:multistatus>`;
		return xml;
	}

	private async generateChildrenXml(dirPath: string): Promise<string> {
		let xml = '';
		try {
			const files = await fs.readdir(dirPath);
			const relativePath = path.relative(this.rootPath, dirPath).replace(/\\/g, '/');
			console.log(`讀取目錄: ${relativePath}, 檔案數量: ${files.length}`);
			for (const file of files) {
				const filePath = path.join(dirPath, file);
				const fileStat = await fs.stat(filePath);
				const fileRelativePath = path.relative(this.rootPath, filePath).replace(/\\/g, '/');
				const isDirectory = fileStat.isDirectory();
				// 目錄一定以 / 結尾
				const fileHref = encodeURI(`/${fileRelativePath}${isDirectory ? '/' : ''}`);
				console.log(`  - ${file} (${isDirectory ? '目錄' : '檔案'}) -> href: ${fileHref}`);
				// 轉義 XML 特殊字元
				const escapedDisplayName = file
					.replace(/&/g, '&amp;')
					.replace(/</g, '&lt;')
					.replace(/>/g, '&gt;')
					.replace(/"/g, '&quot;')
					.replace(/'/g, '&apos;');
				xml += `\n    <D:response>\n        <D:href>${fileHref}</D:href>\n        <D:propstat>\n            <D:prop>\n                <D:resourcetype>\n                    ${isDirectory ? '<D:collection/>' : ''}\n                </D:resourcetype>\n                <D:getcontentlength>${isDirectory ? '0' : fileStat.size}</D:getcontentlength>\n                <D:getlastmodified>${fileStat.mtime.toUTCString()}</D:getlastmodified>\n                <D:displayname>${escapedDisplayName}</D:displayname>\n            </D:prop>\n            <D:status>HTTP/1.1 200 OK</D:status>\n        </D:propstat>\n    </D:response>`;
				// 暫時禁用遞迴，先確保基本功能正常
				// if (isDirectory) {
				//   const depth = this.calculateDepth(dirPath);
				//   if (depth < 5) { // 限制遞迴深度為 5 層
				//     console.log(`  遞迴處理子目錄: ${fileRelativePath}`);
				//     const subChildrenXml = await this.generateChildrenXml(filePath);
				//     xml += subChildrenXml;
				//   } else {
				//     console.log(`  跳過遞迴，已達深度限制: ${fileRelativePath}`);
				//   }
				// }
			}
		} catch (error) {
			console.error('讀取目錄內容時發生錯誤:', error);
		}
		return xml;
	}

	private calculateDepth(dirPath: string): number {
		const relativePath = path.relative(this.rootPath, dirPath);
		if (relativePath === '.') return 0;
		return relativePath.split(path.sep).length;
	}

	private getMimeType(filePath: string): string {
		const ext = path.extname(filePath).toLowerCase();
		const mimeTypes: { [key: string]: string } = {
			'.html': 'text/html',
			'.htm': 'text/html',
			'.css': 'text/css',
			'.js': 'application/javascript',
			'.json': 'application/json',
			'.png': 'image/png',
			'.jpg': 'image/jpeg',
			'.jpeg': 'image/jpeg',
			'.gif': 'image/gif',
			'.svg': 'image/svg+xml',
			'.txt': 'text/plain',
			'.pdf': 'application/pdf',
			'.zip': 'application/zip',
			'.xml': 'application/xml'
		};

		return mimeTypes[ext] || 'application/octet-stream';
	}

	private formatFileSize(bytes: number): string {
		if (bytes === 0) return '0 B';
		const k = 1024;
		const sizes = ['B', 'KB', 'MB', 'GB'];
		const i = Math.floor(Math.log(bytes) / Math.log(k));
		return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
	}
}

// 啟動伺服器
const port = Number.parseInt(runtimeEnv['BIND_PORT']||'3000');
const host = runtimeEnv['BIND_HOST']||'0.0.0.0';
const docRoot = path.resolve(process.cwd(), runtimeEnv['DOC_ROOT']||'./storage');
const server = new WebDAVServer(port, host, docRoot);
server.start();
