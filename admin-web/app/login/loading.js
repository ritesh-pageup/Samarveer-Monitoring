import { Bone } from '@/components/Skeleton';

export default function Loading() {
  return (
    <main className="flex-1 flex items-center justify-center p-base" aria-busy="true">
      <div className="w-full max-w-[400px] bg-light-surface border border-light-border rounded-lg p-xl flex flex-col gap-base">
        <Bone className="h-[32px] w-[200px]" /><Bone className="h-[28px] w-[120px]" /><Bone className="h-[40px] w-full" /><Bone className="h-[40px] w-full" /><Bone className="h-[40px] w-full" />
      </div>
    </main>
  );
}
