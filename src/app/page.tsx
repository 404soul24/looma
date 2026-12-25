import { HomeClient } from '@/components/HomeClient';

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function Page({ searchParams }: PageProps) {
  const params = await searchParams;
  const room = typeof params.room === 'string' ? params.room : '';
  const name = typeof params.name === 'string' ? params.name : '';
  return <HomeClient initialRoom={room} initialName={name} />;
}
