# WebDAV 伺服器

這是一個純 Node.js 實現的 WebDAV 伺服器，不需要任何外部依賴。

## 功能特色

- ✅ 純 Node.js 實現，無外部依賴
- ✅ 使用 fs/promises 異步操作，避免阻塞事件循環
- ✅ 支援基本的 WebDAV 操作：GET, PUT, DELETE, PROPFIND, MKCOL, COPY, MOVE
- ✅ 美觀的目錄瀏覽介面
- ✅ 支援檔案上傳和下載
- ✅ 支援目錄建立和刪除
- ✅ 支援檔案複製和移動
- ✅ CORS 支援

## 安裝

```bash
# 安裝開發依賴（僅用於 TypeScript 編譯）
pnpm install
```

## 執行

```bash
# 使用 tsx 直接執行 TypeScript
pnpm start

# 或使用開發模式（自動重啟）
pnpm dev

# 或者直接使用 Node.js（需要先安裝 tsx）
node start.js

# 或者直接執行（如果已安裝 tsx）
npx tsx index.ts
```

## 使用方法

1. 啟動伺服器後，會在 `http://localhost:3000` 運行（預設監聽 `0.0.0.0:3000`）
2. 根目錄就是腳本所在的資料夾
3. 可以通過瀏覽器訪問目錄列表
4. 支援 WebDAV 客戶端連接

## 自訂設定

您可以修改 `index.ts` 檔案中的伺服器初始化來自訂設定：

```typescript
// 自訂埠號、主機和根目錄
const server = new WebDAVServer(8080, '127.0.0.1', '/path/to/your/folder');
```

參數說明：
- 第一個參數：埠號（預設：3000）
- 第二個參數：主機地址（預設：'0.0.0.0'，表示監聽所有網路介面）
- 第三個參數：根目錄路徑（預設：'.'，表示當前目錄）

## WebDAV 客戶端連接

### Windows 檔案總管
1. 在檔案總管中按 `Win + R`
2. 輸入 `\\localhost@3000`
3. 按確定

### macOS Finder
1. 在 Finder 中按 `Cmd + K`
2. 輸入 `http://localhost:3000`
3. 按連接

### 其他 WebDAV 客戶端
- 伺服器地址：`http://localhost:3000`
- 不需要認證

## 支援的 WebDAV 方法

- `GET` - 下載檔案或瀏覽目錄
- `PUT` - 上傳檔案
- `DELETE` - 刪除檔案或目錄
- `PROPFIND` - 獲取檔案/目錄屬性
- `MKCOL` - 建立目錄
- `COPY` - 複製檔案
- `MOVE` - 移動檔案

## 注意事項

- 伺服器會自動建立不存在的目錄
- 支援遞迴刪除目錄
- 檔案大小會自動格式化顯示
- 支援常見的 MIME 類型 