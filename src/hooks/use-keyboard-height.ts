import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';

/**
 * The height of the software keyboard, or 0 when it is closed.
 *
 * Android's `adjustResize` shrinks the window but does not tell the app how
 * much room the keyboard took, so the composer needs the number to know
 * whether to keep its navigation-bar padding.
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (event) => {
      setHeight(event.endCoordinates.height);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      setHeight(0);
    });

    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return height;
}
