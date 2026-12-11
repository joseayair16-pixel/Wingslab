'use client';

import { use } from 'react';
import DeliveryTicket from './DeliveryTicket';

export default function DeliveryTicketPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  return <DeliveryTicket token={token} />;
}
