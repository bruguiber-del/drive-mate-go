import * as React from "react";
import { Drawer as DrawerPrimitive } from "vaul";
import { Capacitor } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";

import { cn } from "@/lib/utils";

// Compartido entre Drawer (que decide si se puede cerrar arrastrando) y
// DrawerContent (que desplaza el contenido) — un solo listener de teclado
// por Drawer abierto, no uno por cada pieza.
const KeyboardOffsetContext = React.createContext(0);

function useKeyboardOffset(): number {
  const [keyboardOffset, setKeyboardOffset] = React.useState(0);
  React.useEffect(() => {
    // En la app nativa, capacitor.config.ts pone resize:'none' — iOS no
    // mueve ni encoge nada solo, así que sin esto el campo enfocado
    // quedaría tapado por el teclado. Con el plugin sí sabemos la altura
    // real del teclado y desplazamos nosotros mismos el Drawer esa
    // distancia exacta (ver DrawerContent más abajo).
    if (Capacitor.isNativePlatform()) {
      const showSub = Keyboard.addListener("keyboardWillShow", (info) => {
        setKeyboardOffset(info.keyboardHeight);
      });
      const hideSub = Keyboard.addListener("keyboardWillHide", () => {
        setKeyboardOffset(0);
      });
      return () => {
        showSub.then((s) => s.remove());
        hideSub.then((s) => s.remove());
      };
    }
    // Fallback para previsualizar en navegador (Lovable, Chrome, etc.),
    // donde no existe el plugin de Capacitor — visualViewport da una
    // aproximación razonable del hueco que deja un teclado virtual.
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const offset = window.innerHeight - vv.height - vv.offsetTop;
      setKeyboardOffset(Math.max(offset, 0));
    };
    vv.addEventListener("resize", onResize);
    vv.addEventListener("scroll", onResize);
    onResize();
    return () => {
      vv.removeEventListener("resize", onResize);
      vv.removeEventListener("scroll", onResize);
    };
  }, []);
  return keyboardOffset;
}

const Drawer = ({
  shouldScaleBackground = true,
  dismissible,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Root>) => {
  const keyboardOffset = useKeyboardOffset();
  return (
    <KeyboardOffsetContext.Provider value={keyboardOffset}>
      <DrawerPrimitive.Root
        shouldScaleBackground={shouldScaleBackground}
        // Con el teclado abierto, un gesto para bajar a ver el campo tapado
        // se confundía con "arrastrar para cerrar" y cerraba el sheet entero
        // (bug reportado) — mientras hay teclado, solo se puede cerrar
        // explícitamente (botón atrás/X), no arrastrando.
        dismissible={dismissible ?? keyboardOffset === 0}
        {...props}
      />
    </KeyboardOffsetContext.Provider>
  );
};
Drawer.displayName = "Drawer";

const DrawerTrigger = DrawerPrimitive.Trigger;

const DrawerPortal = DrawerPrimitive.Portal;

const DrawerClose = DrawerPrimitive.Close;

const DrawerOverlay = React.forwardRef<
  React.ElementRef<typeof DrawerPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DrawerPrimitive.Overlay ref={ref} className={cn("fixed inset-0 z-50 bg-black/80", className)} {...props} />
));
DrawerOverlay.displayName = DrawerPrimitive.Overlay.displayName;

const DrawerContent = React.forwardRef<
  React.ElementRef<typeof DrawerPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Content>
>(({ className, children, ...props }, ref) => {
  const keyboardOffset = React.useContext(KeyboardOffsetContext);

  return (
    <DrawerPortal>
      <DrawerOverlay />
      <DrawerPrimitive.Content
        ref={ref}
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 mt-24 flex h-auto flex-col rounded-t-[10px] border bg-background",
          className,
        )}
        {...props}
      >
        {/* Transform en un wrapper propio, no en Content: vaul ya controla
            el `transform` de Content para el gesto de arrastre, y pisarlo
            desde React rompería esa animación. */}
        <div
          className="flex h-full min-h-0 flex-col"
          style={{ transform: keyboardOffset ? `translateY(-${keyboardOffset}px)` : undefined }}
        >
          <div className="mx-auto mt-4 h-2 w-[100px] rounded-full bg-muted" />
          {children}
        </div>
      </DrawerPrimitive.Content>
    </DrawerPortal>
  );
});
DrawerContent.displayName = "DrawerContent";

const DrawerHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("grid gap-1.5 p-4 text-center sm:text-left", className)} {...props} />
);
DrawerHeader.displayName = "DrawerHeader";

const DrawerFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("mt-auto flex flex-col gap-2 p-4", className)} {...props} />
);
DrawerFooter.displayName = "DrawerFooter";

const DrawerTitle = React.forwardRef<
  React.ElementRef<typeof DrawerPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DrawerPrimitive.Title
    ref={ref}
    className={cn("text-lg font-semibold leading-none tracking-tight", className)}
    {...props}
  />
));
DrawerTitle.displayName = DrawerPrimitive.Title.displayName;

const DrawerDescription = React.forwardRef<
  React.ElementRef<typeof DrawerPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DrawerPrimitive.Description ref={ref} className={cn("text-sm text-muted-foreground", className)} {...props} />
));
DrawerDescription.displayName = DrawerPrimitive.Description.displayName;

export {
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};
