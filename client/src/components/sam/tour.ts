/** SAM's short guided tour. Each step can take the user to the screen it describes. */
export interface TourStep { title: string; text: string; to?: string; cta?: string }

export function tourSteps(setupRequired: boolean): TourStep[] {
  return [
    {
      title: 'Welcome to Samvok',
      text: 'Welcome to Samvok. I am SAM, the Samvok Assistant Manager. I can help you add products, check stock, view orders, and find your way around. This short tour shows you the three modes.',
    },
    setupRequired
      ? { title: 'First, set up your shop', text: 'This shop is not set up yet. The owner answers a few simple questions: shop name, owner PIN, languages, products and discount limit. I can read each step aloud.', to: '/setup', cta: 'Open setup' }
      : { title: 'Choose a mode', text: 'Everyone starts from the mode screen. Pick Customer, Shopkeeper or Owner depending on who is using this device.', to: '/modes', cta: 'Show the modes' },
    { title: 'Customer mode', text: 'Customers choose their language, then press the big microphone and ask about products, sizes and prices. Samvok answers from your real stock and prices.', to: '/customer', cta: 'Open Customer mode' },
    { title: 'Shopkeeper mode', text: 'At the counter you see what the customer said in your own language, reply by voice, approve discounts and manage orders. It needs a staff PIN.', to: '/shop', cta: 'Open Shopkeeper mode' },
    { title: 'Owner mode', text: 'The owner sees the business dashboard, inventory, employees, settings and AI configuration. It needs the owner PIN.', to: '/owner', cta: 'Open Owner mode' },
    { title: 'Ask me anything', text: 'You can tap Talk to SAM at any time. Try saying: which products are running low, show today’s orders, or explain how to approve a discount. I always ask before changing anything.' },
  ];
}
