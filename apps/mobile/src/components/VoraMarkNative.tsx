import React, { useEffect, useRef } from "react";
import { AccessibilityInfo, Animated, Easing, View } from "react-native";
import Svg, { G, Path } from "react-native-svg";

export type VoraNativeState =
  | "idle"
  | "listening"
  | "thinking"
  | "complete"
  | "approved"
  | "review";

interface VoraMarkNativeProps {
  size?: number;
  state?: VoraNativeState;
  reverse?: boolean;
  accessibilityLabel?: string;
}

const AnimatedG = Animated.createAnimatedComponent(G);

export function VoraMarkNative({
  size = 24,
  state = "idle",
  reverse = false,
  accessibilityLabel,
}: VoraMarkNativeProps) {
  const pose = state === "approved" ? "complete" : state;
  const isSmall = size <= 24;
  const legColor = reverse ? "#F8F6EF" : "#191916";
  const pulseColor =
    pose === "complete" ? "#16A34A" : pose === "review" ? "#D97706" : "#FF501B";

  const legWidth = isSmall ? 21 : 22;
  const pulseWidth = isSmall ? 14 : 12;

  const scaleY = useRef(new Animated.Value(1)).current;
  const translateY = useRef(new Animated.Value(0)).current;
  const rotateDeg = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let mounted = true;
    let activeAnim: Animated.CompositeAnimation | null = null;

    AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (!mounted) return;
      if (reduceMotion) {
        scaleY.setValue(pose === "complete" ? 0.56 : pose === "listening" ? 1.3 : 1);
        translateY.setValue(0);
        rotateDeg.setValue(pose === "thinking" ? 90 : 0);
        return;
      }

      if (pose === "listening") {
        rotateDeg.setValue(0);
        translateY.setValue(0);
        activeAnim = Animated.loop(
          Animated.sequence([
            Animated.timing(scaleY, {
              toValue: 1.36,
              duration: 550,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: false,
            }),
            Animated.timing(scaleY, {
              toValue: 0.78,
              duration: 550,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: false,
            }),
          ])
        );
        activeAnim.start();
      } else if (pose === "thinking") {
        scaleY.setValue(1);
        activeAnim = Animated.loop(
          Animated.sequence([
            Animated.parallel([
              Animated.timing(translateY, {
                toValue: 4,
                duration: 700,
                easing: Easing.bezier(0.77, 0, 0.175, 1),
                useNativeDriver: false,
              }),
              Animated.timing(rotateDeg, {
                toValue: 180,
                duration: 700,
                easing: Easing.bezier(0.77, 0, 0.175, 1),
                useNativeDriver: false,
              }),
            ]),
            Animated.parallel([
              Animated.timing(translateY, {
                toValue: 0,
                duration: 700,
                easing: Easing.bezier(0.77, 0, 0.175, 1),
                useNativeDriver: false,
              }),
              Animated.timing(rotateDeg, {
                toValue: 0,
                duration: 700,
                easing: Easing.bezier(0.77, 0, 0.175, 1),
                useNativeDriver: false,
              }),
            ]),
          ])
        );
        activeAnim.start();
      } else if (pose === "complete") {
        Animated.parallel([
          Animated.spring(scaleY, { toValue: 0.56, bounciness: 0, speed: 16, useNativeDriver: false }),
          Animated.spring(translateY, { toValue: 0, bounciness: 0, speed: 16, useNativeDriver: false }),
          Animated.spring(rotateDeg, { toValue: 0, bounciness: 0, speed: 16, useNativeDriver: false }),
        ]).start();
      } else if (pose === "review") {
        Animated.sequence([
          Animated.timing(scaleY, { toValue: 1.24, duration: 200, useNativeDriver: false }),
          Animated.timing(scaleY, { toValue: 1, duration: 200, useNativeDriver: false }),
          Animated.timing(scaleY, { toValue: 1.24, duration: 200, useNativeDriver: false }),
          Animated.spring(scaleY, { toValue: 1, bounciness: 0, speed: 16, useNativeDriver: false }),
        ]).start();
      } else {
        Animated.parallel([
          Animated.spring(scaleY, { toValue: 1, bounciness: 0, speed: 16, useNativeDriver: false }),
          Animated.spring(translateY, { toValue: 0, bounciness: 0, speed: 16, useNativeDriver: false }),
          Animated.spring(rotateDeg, { toValue: 0, bounciness: 0, speed: 16, useNativeDriver: false }),
        ]).start();
      }
    });

    return () => {
      mounted = false;
      activeAnim?.stop();
    };
  }, [pose, scaleY, translateY, rotateDeg]);

  const rotateStr = rotateDeg.interpolate({
    inputRange: [0, 180],
    outputRange: ["0deg", "180deg"],
  });

  return (
    <View accessible={Boolean(accessibilityLabel)} accessibilityLabel={accessibilityLabel}>
      <Svg width={size} height={size} viewBox="0 0 100 100" fill="none">
        <Path d="M15 23L35 67" stroke={legColor} strokeWidth={legWidth} strokeLinecap="round" />
        <Path d="M85 23L60 78" stroke={legColor} strokeWidth={legWidth} strokeLinecap="round" />
        <AnimatedG
          originX={49}
          originY={26}
          translateY={translateY}
          scaleY={scaleY}
          rotation={rotateStr}
        >
          <Path d="M49 20L49 32" stroke={pulseColor} strokeWidth={pulseWidth} strokeLinecap="round" />
        </AnimatedG>
      </Svg>
    </View>
  );
}
