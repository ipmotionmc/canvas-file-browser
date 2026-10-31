/* Product-side event contract. The demo adapter does not start a CLI or call a model.
 * An Electron adapter can translate its local agent events into these events later.
 * start(request, onEvent) -> { cancel() }; every run emits exactly one terminal event.
 */
(() => {
  const plans = {
    video: [
      { label: '读取分镜与引用素材', target: 'sheet' },
      { label: '关联角色、场景与镜头', target: 'reference' },
      { label: '制作选中的视频片段', target: 'output' },
      { label: '更新 CSV，整理片段', target: 'output' }
    ],
    camera: [
      { label: '读取选中镜头', target: 'sheet' },
      { label: '补充运镜与节奏', target: 'sheet' },
      { label: '更新分镜 CSV', target: 'sheet' }
    ],
    code: [
      { label: '读取分镜时长与片段路径', target: 'sheet' },
      { label: '编写合成脚本', target: 'code' },
      { label: '将脚本放回项目目录', target: 'code' }
    ]
  };
  window.demoAgentAdapter = {
    plan: kind => structuredClone(plans[kind] || plans.camera),
    start(request, emit) {
      const steps = this.plan(request.kind);
      let index = -1, terminal = false;
      const tick = () => {
        if (terminal) return;
        index++;
        if (index === steps.length) {
          terminal = true; clearInterval(timer);
          emit({ type: 'completed', runId: request.id });
        } else emit({ type: 'step', runId: request.id, index, ...steps[index] });
      };
      const timer = setInterval(tick, 1350);
      queueMicrotask(tick);
      return { cancel() {
        if (terminal) return;
        terminal = true; clearInterval(timer);
        emit({ type: 'cancelled', runId: request.id });
      } };
    }
  };
})();
