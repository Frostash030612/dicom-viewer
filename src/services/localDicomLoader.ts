/**
 * 文件说明：本地 DICOM 文件夹/多文件加载服务（src/services/localDicomLoader.ts）
 * 职责：支持点击上传文件夹与拖拽文件夹，兼容 .dcm / .MR / 无后缀 DICOM；
 *       使用 dicom-parser 极速扫头按 SeriesInstanceUID 自动分组、空间排序、注册 dicomfile: imageIds，
 *       并提供本地切片分批预加载方法供 3D Volume 使用。
 */
import { imageLoader } from '@cornerstonejs/core';
import cornerstoneDICOMImageLoader from '@cornerstonejs/dicom-image-loader';
import dicomParser from 'dicom-parser';
import type { PlaneKey } from '../types/viewer';

export interface LocalSeriesGroup {
  seriesUid: string;
  modality: string;
  patientName: string;
  seriesDescription: string;
  rows: number;
  cols: number;
  fileCount: number;
  isMultiFrame: boolean;
  canBuildVolume: boolean;
  volumeBlockedReason?: string;
  defaultWW?: number;
  defaultWL?: number;
  slope: number;
  intercept: number;
  photometric: string;
  imageIds: string[];
  plane: PlaneKey;
}

interface ParsedLocalItem {
  file: File;
  seriesUid: string;
  modality: string;
  patientName: string;
  seriesDescription: string;
  rows: number;
  cols: number;
  samplesPerPixel: number;
  photometric: string;
  numFrames: number;
  instanceNumber?: number;
  ipp?: number[];
  iop?: number[];
  defaultWW?: number;
  defaultWL?: number;
  slope: number;
  intercept: number;
}

function parseNumberArray(ds: dicomParser.DataSet, tag: string): number[] | undefined {
  const raw = ds.string(tag);
  if (!raw) return undefined;
  const nums = raw
    .split('\\')
    .map((v) => Number(v.trim()))
    .filter((n) => Number.isFinite(n));
  return nums.length ? nums : undefined;
}

function parseFirstNumber(ds: dicomParser.DataSet, tag: string): number | undefined {
  return parseNumberArray(ds, tag)?.[0];
}

function formatPatientName(raw?: string): string {
  if (!raw) return '本地患者';
  const cleaned = raw.replace(/\^+/g, ' ').trim();
  return cleaned || '本地患者';
}

//几何判定函数
//根据IOP(0020,0037)行*列叉乘出的法向量最大分量，判断序列是否属于Axial/Sagittal/Coronal
function detectPlaneFromIop(iop?: number[]): PlaneKey {
  if (!iop || iop.length !== 6) return 'axial';
  const [rx, ry, rz, cx, cy, cz] = iop;
  const nx = Math.abs(ry * cz - rz * cy);
  const ny = Math.abs(rz * cx - rx * cz);
  const nz = Math.abs(rx * cy - ry * cx);
  if (nx >= ny && nx >= nz) return 'sagittal';
  if (ny >= nx && ny >= nz) return 'coronal';
  return 'axial';
}

function sortAndAssessGroup(items: ParsedLocalItem[]): {
  sorted: ParsedLocalItem[];
  canBuildVolume: boolean;
  volumeBlockedReason?: string;
} {
  const first = items[0];
  const firstIop = first.iop;
  const allHaveIpp = items.every((x) => x.ipp && x.ipp.length === 3);
  const allSameDims = items.every((x) => x.rows === first.rows && x.cols === first.cols);
  const allSameOri =
    Boolean(firstIop && firstIop.length === 6) &&
    items.every(
      (x) =>
        x.iop &&
        x.iop.length === 6 &&
        x.iop.every((v, idx) => Math.abs(v - firstIop![idx]) < 1e-2)
    );

  let sorted: ParsedLocalItem[];
  let uniqueProjCount = 0;

  //计算法向量来排版切片
  if (firstIop && firstIop.length === 6 && allHaveIpp && items.length > 1) {
    const [rx, ry, rz, cx, cy, cz] = firstIop;
    const nx = ry * cz - rz * cy;
    const ny = rz * cx - rx * cz;
    const nz = rx * cy - ry * cx;

    const projected = items.map((item) => ({
      item,
      proj: item.ipp![0] * nx + item.ipp![1] * ny + item.ipp![2] * nz,
    }));
    uniqueProjCount = new Set(projected.map((p) => p.proj.toFixed(3))).size;

    //空间投影排序
    if (uniqueProjCount > 1) {
      projected.sort((a, b) => a.proj - b.proj);
      //保持空间严格连续，对齐设备的InstanceNumber方向，例如从头到脚的编号
      const firstInst = projected[0].item.instanceNumber;
      const lastInst = projected[projected.length - 1].item.instanceNumber;
      //如果发现顺序相反，就反转排序
      if (firstInst !== undefined && lastInst !== undefined && firstInst > lastInst){
        projected.reverse();
      }
      sorted = projected.map((p) => p.item);
    } else {
      sorted = [...items].sort(
        (a, b) => (a.instanceNumber ?? Number.MAX_SAFE_INTEGER) - (b.instanceNumber ?? Number.MAX_SAFE_INTEGER) || a.file.name.localeCompare(b.file.name)
      );
    }
  } else {
    sorted = [...items].sort(
      (a, b) => (a.instanceNumber ?? Number.MAX_SAFE_INTEGER) - (b.instanceNumber ?? Number.MAX_SAFE_INTEGER) || a.file.name.localeCompare(b.file.name)
    );
  }

  const hasMultiFrame = sorted.some((x) => x.numFrames > 1);
  let canBuildVolume = true;
  let volumeBlockedReason: string | undefined;

  if (hasMultiFrame) {
    canBuildVolume = false;
    volumeBlockedReason = '多帧单文件序列（如 SPECT/超声）默认使用 2D Stack 播放。';
  } else if (sorted.length < 2) {
    canBuildVolume = false;
    volumeBlockedReason = '当前序列只有 1 张切片，仅支持 2D Stack，不支持 3D Volume。';
  } else if (first.samplesPerPixel !== 1) {
    canBuildVolume = false;
    volumeBlockedReason = '彩色多通道影像不支持 3D Volume 重建。';
  } else if (!allHaveIpp || !firstIop || firstIop.length !== 6) {
    canBuildVolume = false;
    volumeBlockedReason = '缺少空间坐标（IPP/IOP），无法构建 3D Volume。';
  } else if (!allSameDims || !allSameOri || uniqueProjCount < 2) {
    canBuildVolume = false;
    volumeBlockedReason = '切片尺寸、方向或空间位置不满足 3D Volume 连续重建条件。';
  }

  return { sorted, canBuildVolume, volumeBlockedReason };
}

/**
 * 解析用户选择的本地文件夹/多文件（不限制 .dcm 后缀，兼容 .MR / 无后缀 DICOM），
 * 按 SeriesInstanceUID 自动分组，并注册 dicomfile: imageIds。
 */
export async function parseLocalDicomFiles(
  files: File[],
  onProgress?: (parsed: number, total: number) => void
): Promise<LocalSeriesGroup[]> {
  const candidates = files.filter((f) => f.size > 128);
  const groupMap = new Map<string, ParsedLocalItem[]>();

  for (let i = 0; i < candidates.length; i++) {
    const file = candidates[i];
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      // 只解析到 PixelData (7FE0,0010) 之前，大幅提升大文件夹解析速度
      const ds = dicomParser.parseDicom(buf, { untilTag: 'x7fe00010' });
      const rows = ds.uint16('x00280010');
      const cols = ds.uint16('x00280011');
      if (!rows || !cols) continue;

      const seriesUid =
        ds.string('x0020000e') ||
        `LOCAL_FOLDER_${(file.webkitRelativePath || file.name).split('/').slice(0, -1).join('/')}`;

      const item: ParsedLocalItem = {
        file,
        seriesUid,
        modality: ds.string('x00080060') || 'OT',
        patientName: formatPatientName(ds.string('x00100010')),
        seriesDescription: ds.string('x0008103e') || file.name,
        rows,
        cols,
        samplesPerPixel: ds.uint16('x00280002') ?? 1,
        photometric: ds.string('x00280004') || 'MONOCHROME2',
        numFrames: Math.max(1, Math.floor(parseFirstNumber(ds, 'x00280008') ?? 1)),
        instanceNumber: parseFirstNumber(ds, 'x00200013'),
        ipp: parseNumberArray(ds, 'x00200032'),
        iop: parseNumberArray(ds, 'x00200037'),
        defaultWW: parseFirstNumber(ds, 'x00281051'),
        defaultWL: parseFirstNumber(ds, 'x00281050'),
        slope: parseFirstNumber(ds, 'x00281053') ?? 1,
        intercept: parseFirstNumber(ds, 'x00281052') ?? 0,
      };

      if (!groupMap.has(seriesUid)) {
        groupMap.set(seriesUid, []);
      }
      groupMap.get(seriesUid)!.push(item);
    } catch {
      // 跳过文件夹中的非 DICOM 文件
    }

    if (onProgress && ((i + 1) % 20 === 0 || i === candidates.length - 1)) {
      onProgress(i + 1, candidates.length);
    }
  }

  const groups: LocalSeriesGroup[] = [];
  for (const [seriesUid, items] of groupMap.entries()) {
    const { sorted, canBuildVolume, volumeBlockedReason } = sortAndAssessGroup(items);
    const first = sorted[0];
    const imageIds: string[] = [];
    let isMultiFrame = false;

    for (const entry of sorted) {
      const baseId = cornerstoneDICOMImageLoader.wadouri.fileManager.add(entry.file);
      if (entry.numFrames > 1) {
        isMultiFrame = true;
        for (let f = 1; f <= entry.numFrames; f++) {
          imageIds.push(`${baseId}?frame=${f}`);
        }
      } else {
        imageIds.push(baseId);
      }
    }

    groups.push({
      seriesUid,
      modality: first.modality,
      patientName: first.patientName,
      seriesDescription: first.seriesDescription,
      rows: first.rows,
      cols: first.cols,
      fileCount: sorted.length,
      isMultiFrame,
      canBuildVolume,
      volumeBlockedReason,
      defaultWW: first.defaultWW,
      defaultWL: first.defaultWL,
      slope: first.slope,
      intercept: first.intercept,
      photometric: first.photometric,
      imageIds,
      plane: detectPlaneFromIop(first.iop),
    });
  }

  // 按模态和患者名排序，展示更整齐
  groups.sort(
    (a, b) =>
      a.modality.localeCompare(b.modality) ||
      a.patientName.localeCompare(b.patientName) ||
      a.seriesDescription.localeCompare(b.seriesDescription)
  );
  return groups;
}

/**
 * 预加载本地 dicomfile: 图像批次，使 wadouri 元数据进入缓存，供 Volume MPR 使用。
 */
export async function preloadLocalImagesForVolume(
  imageIds: string[],
  onProgress?: (loaded: number, total: number) => void
): Promise<void> {
  const batchSize = 16;
  for (let i = 0; i < imageIds.length; i += batchSize) {
    const batch = imageIds.slice(i, i + batchSize);
    await Promise.all(batch.map((id) => imageLoader.loadAndCacheImage(id)));
    onProgress?.(Math.min(i + batch.length, imageIds.length), imageIds.length);
  }
}

/**
 * 递归读取拖拽进来的文件夹或文件列表（兼容浏览器 webkitGetAsEntry）。
 */
export async function collectFilesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const files: File[] = [];
  const items = Array.from(dt.items || []);

  const readEntry = (entry: FileSystemEntry): Promise<void> =>
    new Promise((resolve) => {
      if (entry.isFile) {
        (entry as FileSystemFileEntry).file(
          (f) => {
            files.push(f);
            resolve();
          },
          () => resolve()
        );
      } else if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        const readBatch = () => {
          reader.readEntries(
            async (entries) => {
              if (!entries.length) {
                resolve();
                return;
              }
              for (const child of entries) {
                await readEntry(child);
              }
              readBatch();
            },
            () => resolve()
          );
        };
        readBatch();
      } else {
        resolve();
      }
    });

  const entries = items
    .map((it) =>
      (it as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.()
    )
    .filter((e): e is FileSystemEntry => Boolean(e));

  if (entries.length > 0) {
    for (const entry of entries) {
      await readEntry(entry);
    }
    return files;
  }

  return Array.from(dt.files || []);
}
