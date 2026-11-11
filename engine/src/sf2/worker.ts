import { parseSf2, presetInfoList, validateSf2Document, type Sf2Document } from "./parser";

interface ParseRequest {
  type: "parse";
  id: number;
  sf2Id: string;
  bytes: ArrayBuffer;
}

interface CancelRequest {
  type: "cancel";
  id: number;
}

interface ParseResponse {
  type: "result";
  id: number;
  sf2Id: string;
  doc: Sf2Document;
}

interface ErrorResponse {
  type: "error";
  id: number;
  message: string;
}

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ParseRequest | CancelRequest>) => void) | null;
  postMessage(message: ParseResponse | ErrorResponse, transfer?: Transferable[]): void;
};
const cancelled = new Set<number>();

scope.onmessage = (event) => {
  const request = event.data;
  if (request.type === "cancel") {
    cancelled.add(request.id);
    return;
  }
  if (cancelled.has(request.id)) {
    cancelled.delete(request.id);
    return;
  }
  try {
    const doc = parseSf2(request.bytes);
    validateSf2Document(doc);
    // Executa a leitura de presets dentro do Worker também. O host usa o
    // documento retornado para preservar exatamente os nomes e o Program Change.
    presetInfoList(doc);
    if (cancelled.has(request.id)) {
      cancelled.delete(request.id);
      return;
    }
    scope.postMessage(
      { type: "result", id: request.id, sf2Id: request.sf2Id, doc },
      [doc.pcm.buffer as ArrayBuffer],
    );
  } catch (error) {
    cancelled.delete(request.id);
    scope.postMessage({
      type: "error",
      id: request.id,
      message: error instanceof Error ? error.message : "falha ao analisar SF2",
    });
  }
};
