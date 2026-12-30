import { Bone, SkeletonCard, SkeletonHeader, SkeletonPage } from '@/components/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="Loading help" width="max-w-[1200px]">
      <SkeletonHeader />
      {[0, 1, 2].map((i) => (
        <SkeletonCard key={i}><Bone className="h-[20px] w-[220px]" />{[0, 1, 2, 3].map((j) => <Bone key={j} className="h-[14px] w-full" />)}</SkeletonCard>
      ))}
    </SkeletonPage>
  );
}
