import CardPaymentCheckout from '../../../components/CardPaymentCheckout';

// El pago con tarjeta nunca debe servirse como HTML estático: el borrador de
// checkout vive en memoria de la pestaña y se pierde si Amplify entrega una
// copia cacheada o fuerza una navegación completa.
export const dynamic = 'force-dynamic';

export default function CardPaymentPage() {
  return <CardPaymentCheckout />;
}
