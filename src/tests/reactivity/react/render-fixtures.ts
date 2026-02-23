export type RenderCounts = {
  p1View: number;
  p2View: number;
  p1CommentsView: number;
  userView: number;
};

export const createRenderCounts = (): RenderCounts => {
  return {
    p1View: 0,
    p2View: 0,
    p1CommentsView: 0,
    userView: 0
  };
};

export const resetRenderCounts = (counts: RenderCounts): void => {
  counts.p1View = 0;
  counts.p2View = 0;
  counts.p1CommentsView = 0;
  counts.userView = 0;
};
