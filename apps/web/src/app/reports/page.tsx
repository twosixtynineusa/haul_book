import { MileageReportsPage } from '@/components/mileage-reports-page';

export default async function Reports({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string; truckId?: string; from?: string; to?: string }>;
}) {
  const query = await searchParams;
  return (
    <MileageReportsPage
      companyId={query.companyId}
      truckId={query.truckId}
      initialFrom={query.from}
      initialTo={query.to}
    />
  );
}
