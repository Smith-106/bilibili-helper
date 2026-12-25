// 全局浏览器扩展与页面环境类型声明（供 tsc --noEmit / checkJs 静态类型检查使用）

declare const __APP_VERSION__: string;
declare const __BH_TEST_PROBE__: boolean;

declare module '*.css' {
  const cssText: string;
  export default cssText;
}

declare namespace chrome {
  namespace runtime {
    const lastError: { message?: string } | undefined;
    function getURL(path: string): string;
    function getManifest(): { version?: string; [key: string]: any };
    const onMessage: {
      addListener(
        callback: (
          message: any,
          sender: any,
          sendResponse: (response?: any) => void
        ) => boolean | void
      ): void;
    };
  }
  namespace storage {
    interface StorageArea {
      get(keys?: string | string[] | Record<string, any> | null): Promise<Record<string, any>>;
      get(keys: string | string[] | Record<string, any> | null, callback: (items: Record<string, any>) => void): void;
      set(items: Record<string, any>): Promise<void>;
      set(items: Record<string, any>, callback: () => void): void;
      remove(keys: string | string[]): Promise<void>;
      remove(keys: string | string[], callback: () => void): void;
    }
    const local: StorageArea;
    const onChanged: {
      addListener(callback: (changes: Record<string, { oldValue?: any; newValue?: any }>, areaName: string) => void): void;
    };
  }
  namespace tabs {
    function query(queryInfo: Record<string, any>): Promise<Array<{ id?: number; url?: string; title?: string }>>;
    function create(createProperties: { url?: string }): Promise<any>;
    function sendMessage(tabId: number, message: any, callback?: (response: any) => void): void;
  }
}

interface PerformanceMemory {
  jsHeapSizeLimit: number;
  totalJSHeapSize: number;
  usedJSHeapSize: number;
}

interface Performance {
  memory?: PerformanceMemory;
}

interface Window {
  __INITIAL_STATE__?: any;
  __PLAYURL_HYDRATE_DATA__?: any;
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<any>;
}

interface FileSystemDirectoryHandle {
  values?: () => AsyncIterable<any>;
  removeEntry: (name: string) => Promise<void>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<any>;
}

interface Navigator {
  locks?: {
    request: (
      name: string,
      options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean },
      callback: (lock: any) => Promise<any> | any
    ) => Promise<any>;
  };
}
