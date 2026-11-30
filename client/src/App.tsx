import { SamProvider } from './components/sam/SamDock';
import { AppHeader } from './components/AppHeader';
import { useStoreInfo } from './lib/hooks';
import { Link, useRoute } from './lib/router';
import { AboutPage } from './pages/AboutPage';
import { CustomerPage } from './pages/CustomerPage';
import { LandingPage } from './pages/LandingPage';
import { ModesPage } from './pages/ModesPage';
import { OrderPage } from './pages/OrderPage';
import { OwnerPage } from './pages/OwnerPage';
import { SetupPage } from './pages/SetupPage';
import { ShopPage } from './pages/ShopPage';

function NotFound() {
  return (
    <div className="min-h-full"><AppHeader />
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-3xl font-bold">Page not found</h1>
        <p className="mt-3 text-lg text-fg-soft">That address is not part of Samvok.</p>
        <Link to="/" className="mt-6 inline-flex min-h-12 items-center rounded-lg bg-primary px-5 font-semibold text-on-primary">Go home</Link>
      </main>
    </div>
  );
}

export function App() {
  const { path } = useRoute();
  const { info, voice, reasoning, error, reload } = useStoreInfo();
  let page;
  switch (path) {
    case '/': page = <LandingPage info={info} voice={voice} reasoning={reasoning} error={error} />; break;
    case '/modes': page = <ModesPage info={info} />; break;
    case '/about': page = <AboutPage />; break;
    case '/setup': page = <SetupPage info={info} voice={voice} reload={reload} />; break;
    case '/customer': page = <CustomerPage info={info} voice={voice} />; break;
    case '/customer/order': page = <OrderPage info={info} voice={voice} />; break;
    case '/shop': page = <ShopPage info={info} voice={voice} />; break;
    case '/owner': page = <OwnerPage info={info} voice={voice} reasoning={reasoning} reload={reload} />; break;
    default: page = <NotFound />;
  }
  return <SamProvider voice={voice} setupRequired={!!info?.setup.setupRequired}>{page}</SamProvider>;
}
