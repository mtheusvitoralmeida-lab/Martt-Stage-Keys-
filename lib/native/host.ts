/**
 * Implementação nativa da ponte do MARTT KEYS.
 *
 * O motor roda dentro do WebView; tudo o que depende do sistema operacional
 * passa por aqui: escolher arquivo .sf2 (com transferência em blocos para não
 * estourar a ponte), salvar exportações, permissão de microfone, haptics e
 * persistência espelhada.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { Asset } from "expo-asset";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import { PermissionsAndroid, Platform } from "react-native";

/** tamanho de cada bloco enviado ao WebView (base64) */
const CHUNK_SIZE = 480_000;
/** limite de tamanho para importação de SoundFont */
const MAX_FILE_BYTES = 64 * 1024 * 1024;

interface PickedEntry {
  name: string;
  base64: string;
}

const picked = new Map<string, PickedEntry>();
const bundled = new Map<string, PickedEntry>();

export interface HostRequest {
  id?: number;
  type?: string;
  source?: string;
  accept?: string;
  token?: string;
  index?: number;
  fileName?: string;
  text?: string;
  key?: string;
  value?: string;
  kind?: string;
  [key: string]: unknown;
}

export interface HostResponse {
  source: "martt-host";
  id: number;
  ok: boolean;
  data?: unknown;
  error?: string;
}

function fail(id: number, error: string): HostResponse {
  return { source: "martt-host", id, ok: false, error };
}

/** Escolhe um arquivo e guarda o conteúdo em memória para leitura em blocos. */
async function pickFile(req: HostRequest): Promise<HostResponse> {
  const id = req.id ?? 0;
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: "*/*",
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.length) return fail(id, "cancelado");
    const asset = result.assets[0];
    const base64 = await FileSystem.readAsStringAsync(asset.uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const byteLength = Math.floor((base64.length * 3) / 4);
    if (byteLength > MAX_FILE_BYTES) return fail(id, "arquivo maior que 64 MB");
    const token = `pick${Date.now().toString(36)}`;
    picked.set(token, { name: asset.name ?? "arquivo.sf2", base64 });
    if (picked.size > 4) {
      const oldest = [...picked.keys()][0];
      if (oldest) picked.delete(oldest);
    }
    return {
      source: "martt-host",
      id,
      ok: true,
      data: { name: asset.name ?? "arquivo.sf2", size: byteLength, token },
    };
  } catch (err) {
    return fail(id, err instanceof Error ? err.message : "falha ao escolher arquivo");
  }
}

function readChunk(req: HostRequest): HostResponse {
  const id = req.id ?? 0;
  const entry = req.token ? picked.get(req.token) : undefined;
  if (!entry) return fail(id, "arquivo expirado, escolha novamente");
  const index = req.index ?? 0;
  const start = index * CHUNK_SIZE;
  const chunk = entry.base64.slice(start, start + CHUNK_SIZE);
  return {
    source: "martt-host",
    id,
    ok: true,
    data: { base64: chunk, done: start + chunk.length >= entry.base64.length },
  };
}

async function loadBundledSf2(req: HostRequest): Promise<HostResponse> {
  const id = req.id ?? 0;
  try {
    const asset = Asset.fromModule(require("../../engine/assets/soundfonts/GeneralUser-GS.sf2"));
    await asset.downloadAsync();
    const uri = asset.localUri ?? asset.uri;
    const base64 = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const token = `bundled${Date.now().toString(36)}`;
    const size = Math.floor((base64.length * 3) / 4);
    bundled.set(token, { name: "GeneralUser-GS.sf2", base64 });
    return { source: "martt-host", id, ok: true, data: { name: "GeneralUser-GS.sf2", size, token } };
  } catch (err) {
    return fail(id, err instanceof Error ? err.message : "SF2 oficial indisponível");
  }
}

function readBundledChunk(req: HostRequest): HostResponse {
  const id = req.id ?? 0;
  const entry = req.token ? bundled.get(req.token) : undefined;
  if (!entry) return fail(id, "banco oficial expirado");
  const index = req.index ?? 0;
  const start = index * CHUNK_SIZE;
  const chunk = entry.base64.slice(start, start + CHUNK_SIZE);
  return {
    source: "martt-host",
    id,
    ok: true,
    data: { base64: chunk, done: start + chunk.length >= entry.base64.length },
  };
}

async function saveText(req: HostRequest): Promise<HostResponse> {
  const id = req.id ?? 0;
  try {
    const dir = `${FileSystem.documentDirectory}exports/`;
    const info = await FileSystem.getInfoAsync(dir);
    if (!info.exists) await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    const path = `${dir}${req.fileName ?? "export.json"}`;
    await FileSystem.writeAsStringAsync(path, req.text ?? "", {
      encoding: FileSystem.EncodingType.UTF8,
    });
    return { source: "martt-host", id, ok: true, data: { path } };
  } catch (err) {
    return fail(id, err instanceof Error ? err.message : "falha ao salvar");
  }
}

async function micPermission(req: HostRequest): Promise<HostResponse> {
  const id = req.id ?? 0;
  if (Platform.OS !== "android") {
    return { source: "martt-host", id, ok: true, data: { granted: true } };
  }
  try {
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      {
        title: "Microfone",
        message:
          "O MARTT KEYS usa o microfone apenas para a detecção de nota por áudio.",
        buttonPositive: "Permitir",
        buttonNegative: "Negar",
      },
    );
    return {
      source: "martt-host",
      id,
      ok: true,
      data: { granted: result === PermissionsAndroid.RESULTS.GRANTED },
    };
  } catch (err) {
    return fail(id, err instanceof Error ? err.message : "falha na permissão");
  }
}

function haptic(req: HostRequest): HostResponse {
  const id = req.id ?? 0;
  const kind = req.kind ?? "light";
  try {
    if (kind === "success") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else if (kind === "heavy") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    } else if (kind === "medium") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } else {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  } catch {
    /* haptics indisponível */
  }
  return { source: "martt-host", id, ok: true, data: null };
}

async function persist(req: HostRequest): Promise<HostResponse> {
  const id = req.id ?? 0;
  try {
    if (req.key) await AsyncStorage.setItem(req.key, req.value ?? "");
    return { source: "martt-host", id, ok: true, data: null };
  } catch (err) {
    return fail(id, err instanceof Error ? err.message : "falha ao persistir");
  }
}

async function restore(req: HostRequest): Promise<HostResponse> {
  const id = req.id ?? 0;
  try {
    const value = req.key ? await AsyncStorage.getItem(req.key) : null;
    return { source: "martt-host", id, ok: true, data: { value } };
  } catch (err) {
    return fail(id, err instanceof Error ? err.message : "falha ao restaurar");
  }
}

/** Trata uma mensagem vinda do motor e devolve a resposta. */
export async function handleHostRequest(req: HostRequest): Promise<HostResponse> {
  const id = req.id ?? 0;
  switch (req.type) {
    case "pickFile":
      return pickFile(req);
    case "readChunk":
      return readChunk(req);
    case "loadBundledSf2":
      return loadBundledSf2(req);
    case "readBundledChunk":
      return readBundledChunk(req);
    case "saveText":
      return saveText(req);
    case "micPermission":
      return micPermission(req);
    case "haptic":
      return haptic(req);
    case "persist":
      return persist(req);
    case "restore":
      return restore(req);
    default:
      return fail(id, `comando desconhecido: ${req.type ?? "?"}`);
  }
}
