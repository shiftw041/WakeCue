const DATABASE_NAME = "wakecue.media.v1";
const STORE_NAME = "assets";
const CUE_ID = "custom-cue";

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error("Audio storage transaction was aborted"));
    transaction.onerror = () => reject(transaction.error || new Error("Audio storage transaction failed"));
  });
}

export class AudioStore {
  constructor(factory = indexedDB) {
    this.factory = factory;
    this.databasePromise = null;
  }

  open() {
    if (this.databasePromise) return this.databasePromise;
    this.databasePromise = new Promise((resolve, reject) => {
      const request = this.factory.open(DATABASE_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.databasePromise;
  }

  async loadCue() {
    const database = await this.open();
    const transaction = database.transaction(STORE_NAME, "readonly");
    return requestResult(transaction.objectStore(STORE_NAME).get(CUE_ID));
  }

  async saveCue(blob, name = "我的点名录音") {
    if (!(blob instanceof Blob) || !blob.type.startsWith("audio/")) {
      throw new TypeError("Cue must be an audio blob");
    }
    const database = await this.open();
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const completion = transactionDone(transaction);
    const request = transaction.objectStore(STORE_NAME).put({
      id: CUE_ID,
      blob,
      name,
      type: blob.type,
      size: blob.size,
      updatedAt: Date.now()
    });
    await Promise.all([requestResult(request), completion]);

    const stored = await this.loadCue();
    if (!(stored?.blob instanceof Blob) || stored.blob.size !== blob.size || stored.blob.type !== blob.type) {
      throw new Error("Audio storage readback verification failed");
    }
    return stored;
  }

  async clearCue() {
    const database = await this.open();
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const completion = transactionDone(transaction);
    const request = transaction.objectStore(STORE_NAME).delete(CUE_ID);
    await Promise.all([requestResult(request), completion]);
  }
}
