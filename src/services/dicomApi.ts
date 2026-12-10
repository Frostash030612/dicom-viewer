/**
 * 文件说明：Orthanc DICOMweb 远程接口服务（src/services/dicomApi.ts）
 * 职责：通过 QIDO-RS 查询检查（Study）和序列（Series），通过 WADO-RS 拉取序列 /metadata、
 *       按空间坐标（IPP/IOP 法向量）排序切片、注入元数据并拼接 wadors: 格式的 imageIds。
 */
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

//按空间位置给切片排序
function sortInstances(instances: DicomJson[]): DicomJson[]{
    const ori = getTagNumberArray(instances[0], '00200037');
    const allHavePos = instances.every((i) => getTagNumberArray(i, '00200032').length === 3);

    if (ori.length === 6 && allHavePos && instances.length > 1){
        const [rx, ry, rz, cx, cy, cz] = ori;
        //法向量 = 行 * 列
        const nx = ry * cz - rz * cy;
        const ny = rz * cx - rx * cz;
        const nz = rx * cy - ry * cx;

        const list = instances.map((inst) => {
            const [px,py,pz] = getTagNumberArray(inst, '00200032');
            return { inst, proj: px*nx + py*ny + pz*nz};
        });
        const unique = new Set(list.map((x) => x.proj.toFixed(3)));
        if (unique.size > 1){
            list.sort((a,b) => a.proj - b.proj);
            return list.map((x) => x.inst);
        }
    }

    return [...instances].sort(
        (a,b) => (getTagNumber(a, '00200013') ?? 0) - (getTagNumber(b, '00200013') ?? 0)
    );
}

//拉取元数据序列，注册cornerstone，然后返回imageIds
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

    const sorted = sortInstances(instances);
    const origin = window.location.origin;
    const imageIds: string[] = [];

    for (const inst of sorted) {
        const sopUid = getTagString(inst, '00080018');
        const numFrames = Math.max(1, Math.floor(getTagNumber(inst, '00280008') ?? 1));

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
        }
    }

    return imageIds;
}