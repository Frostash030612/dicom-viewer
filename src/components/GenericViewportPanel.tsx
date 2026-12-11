/**
 * 文件说明：Generic 扩展视图占位组件（src/components/GenericViewportPanel.tsx）
 * 职责：为顶部「Generic」模式提供独立渲染容器与占位界面，后续可扩展多模态融合、定量分析等功能。
 */

interface GenericViewportPanelProps {
  visible: boolean;
}

export function GenericViewportPanel({ visible }: GenericViewportPanelProps) {
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        border: '1px dashed #334155',
        borderRadius: 8,
        background: '#0f172a',
        color: '#94a3b8',
        gap: 8,
        visibility: visible ? 'visible' : 'hidden',
        pointerEvents: visible ? 'auto' : 'none',
        zIndex: visible ? 2 : 0,
      }}
    >
      <div style={{ fontSize: 16, fontWeight: 600, color: '#cbd5e1' }}>Generic 视图（预留）</div>
      <div style={{ fontSize: 13 }}>当前模式暂未配置，后续可按需接入自定义视图逻辑。</div>
    </div>
  );
}
