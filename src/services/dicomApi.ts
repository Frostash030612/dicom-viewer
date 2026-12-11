/**
 * 文件说明：Orthanc DICOMweb 远程接口服务（src/services/dicomApi.ts）
 * 职责：通过 QIDO-RS 查询检查（Study）和序列（Series），通过 WADO-RS 拉取序列 /metadata、
 *       注入 wadors 元数据后直接调用 Cornerstone3D 官方 utilities.sortImageIdsAndGetSpacing 排序并返回 imageIds。
 */
import { utilities as csUtilities } from "@cornerstonejs/core";
import cornerstoneDICOMImageLoader from "@cornerstonejs/dicom-image-loader";

// DICOM JSON的结构，一个tag对应一个value
export type DicomJson = Record<string, { vr?: string; Value?: unknown[]}>;


//提取字符串
export function getTagString(obj: DicomJson, tag: string, fallback = '-'){
    const val = obj[tag]?.Value?.[0];
    if (typeof val ==='string') return val;
    if (typeof val === 'number') return String(val);
    if (val && typeof val === 'object' && 'Alphabetic' in val) {
        return String((val as { Alphabetic?: string }).Alphabetic ?? fallback);
    }
    return fallback;
}

//提取数字
export function getTagNumber(obj: DicomJson, tag: string): number | undefined{
    const raw = obj[tag]?.Value?.[0];
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
}

//提取数字字符串
function getTagNumberArray(obj: DicomJson, tag: string): number[] {
  const arr = obj[tag]?.Value;
  if (!Array.isArray(arr)) return [];
  return arr.map((v) => Number(v)).filter((n) => Number.isFinite(n));
}

//QIDO-RS
//拉取全部检查
export async function fetchStudies(): Promise<DicomJson[]> {
    const res = await fetch('/dicom-web/studies?includefield=all&includefield=00081030',{
        headers: { Accept: 'application/dicom+json'},
    });
    if (!res.ok) throw new Error(`QIDO-RS /studies 失败: HTTP ${res.status}`);
    return (await res.json()) as DicomJson[];
}

//拉取某个检查下的所有序列
export async function fetchSeries(studyUid: string): Promise<DicomJson[]> {
    const res = await fetch(
        `/dicom-web/studies/${encodeURIComponent(studyUid)}/series?includefield=all`,
        { headers: { Accept: 'application/dicom+json' } }
    );
    if (!res.ok) throw new Error(`QIDO-RS /series 失败: HTTP ${res.status}`);
    return (await res.json()) as DicomJson[];
}

//拉取元数据序列，注册cornerstone，远程使用官方 sortImageIdsAndGetSpacing 排序并返回 imageIds
export async function fetchSeriesImageIds(
    studyUid: string,
    seriesUid: string
): Promise<string[]> {
    const res = await fetch(
         `/dicom-web/studies/${encodeURIComponent(studyUid)}/series/${encodeURIComponent(seriesUid)}/metadata`,
        { headers: { Accept: 'application/dicom+json' } }
    );
    if (!res.ok) throw new Error(`WADO-RS /metadata 失败: HTTP ${res.status}`);

    const instances = (await res.json()) as DicomJson[];
    if (!instances.length) return [];

    //过滤非像素
    if (!getTagNumber(instances[0], '00280010')){
        throw new Error('该序列为非像素 DICOM 对象（如 SR 报告），无法渲染');
    }

    //先按 InstanceNumber 兜底排序（兼容缺坐标或多帧单文件）
    const baseSorted = [...instances].sort(
        (a, b) => (getTagNumber(a, '00200013') ?? 0) - (getTagNumber(b, '00200013') ?? 0)
    );

    const origin = window.location.origin;
    const imageIds: string[] = [];
    const instNumMap = new Map<string, number | undefined>();
    let hasMultiFrame = false;

    for (const inst of baseSorted) {
        const sopUid = getTagString(inst, '00080018');
        const numFrames = Math.max(1, Math.floor(getTagNumber(inst, '00280008') ?? 1));
        const instNum = getTagNumber(inst, '00200013');
        if (numFrames > 1) hasMultiFrame = true;

        for (let frame = 1; frame <= numFrames; frame++) {
            const imageId = `wadors:${origin}/dicom-web/studies/${encodeURIComponent(
                studyUid
            )}/series/${encodeURIComponent(seriesUid)}/instances/${encodeURIComponent(
                sopUid
            )}/frames/${frame}`;

            //把该帧DICOM JSON元数据给wadors loader
            cornerstoneDICOMImageLoader.wadors.metaDataManager.add(
                imageId,
                inst as unknown as Parameters<
                    typeof cornerstoneDICOMImageLoader.wadors.metaDataManager.add
                >[1]
            );
            imageIds.push(imageId);
            instNumMap.set(imageId, instNum);
        }
    }

    //远程 WADO-RS 元数据已全部注入缓存，满足空间坐标条件时直接调用 Cornerstone 官方排序 API
    const allHaveGeometry =
        !hasMultiFrame &&
        imageIds.length > 1 &&
        getTagNumberArray(baseSorted[0], '00200037').length === 6 &&
        baseSorted.every((inst) => getTagNumberArray(inst, '00200032').length === 3);

    if (allHaveGeometry) {
        try {
            const { sortedImageIds } = csUtilities.sortImageIdsAndGetSpacing(imageIds);
            //对齐设备 InstanceNumber 方向（避免从头到脚编号的序列与 RadiAnt 相反）
            const firstInst = instNumMap.get(sortedImageIds[0]);
            const lastInst = instNumMap.get(sortedImageIds[sortedImageIds.length - 1]);
            if (firstInst !== undefined && lastInst !== undefined && firstInst > lastInst) {
                sortedImageIds.reverse();
            }
            return sortedImageIds;
        } catch {
            //坐标异常时回退到基础排序
        }
    }

    return imageIds;
}