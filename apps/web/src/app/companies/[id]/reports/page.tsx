import { redirect } from 'next/navigation';

export default async function Reports({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { id } = await params;
  const period = await searchParams;
  const query = new URLSearchParams({ companyId: id });
  if (period.from) query.set('from', period.from);
  if (period.to) query.set('to', period.to);
  redirect(`/reports?${query}`);
}
