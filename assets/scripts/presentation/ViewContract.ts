/**
 * 契约 C：统一视图、渲染与触摸协议。
 * 全局统一使用 IScreenView<TSnapshot>（不另造 ILevelView）；
 * 所有 View 通过构造函数注入强类型回调向 AppRoot 汇报用户意图，
 * View 层严禁直接修改 domain 状态或写死数值。
 */
import type { SafeInsets } from './UiSpec';

export interface TouchPoint {
 /** 已转换为 720×1280 逻辑坐标系（左上角为原点，y 向下） */
 x: number;
 y: number;
}

export interface IScreenView<TSnapshot = unknown> {
 layout(width: number, height: number, insets: SafeInsets): void;
 render(snapshot: TSnapshot): void;
 onTouchStart(p: TouchPoint): void;
 onTouchMove?(p: TouchPoint): void;
 onTouchEnd?(p: TouchPoint): void;
 onTouchCancel?(p: TouchPoint): void;
 dispose(): void;
}