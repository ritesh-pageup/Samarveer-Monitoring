import { SkeletonChart, SkeletonHeader, SkeletonList, SkeletonPage, SkeletonStats, SkeletonTable, SkeletonTabs } from '@/components/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="Loading the report">
      <SkeletonHeader controls={3} />
      <SkeletonTabs count={3} />
      <SkeletonStats count={4} />
      <div className="grid grid-cols-1 xl:grid-cols-[2fr_1fr] gap-lg items-start">
        <SkeletonChart height={220} bars={7} />
        <SkeletonList rows={5} />
      </div>
      <SkeletonTable rows={8} cols={7} />
    </SkeletonPage>
  );
}
