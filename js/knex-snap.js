export function createKnexSnapSystem({ THREE, state, getFlexibleLocalFrame, dragState, getActiveSelectionMembers, snapIndicatorRing, snapConnectorLine, getPendingFlexConnection, getPendingHingeConnection, getActiveCamera, setStatus, updateSceneNotesPositions, transformControls, updateFlexibleHandles }) {
    function createFlexibleRodBaseGeometry(sourceGeometry) {
      sourceGeometry.computeBoundingBox();
      const box = sourceGeometry.boundingBox;
      const size = new THREE.Vector3();
      box.getSize(size);
      const axis = size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2;
      const attr = sourceGeometry.attributes.position;
      const vertices = [];
      const index = sourceGeometry.index;
      const vertexCount = index ? index.count : attr.count;
      const maxAxialStep = 2.5;
      const appendTriangle = (a, b, c) => {
        vertices.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      };
      const interpolate = (a, b, c, i, j, steps) => new THREE.Vector3(
        a.x + ((b.x - a.x) * i + (c.x - a.x) * j) / steps,
        a.y + ((b.y - a.y) * i + (c.y - a.y) * j) / steps,
        a.z + ((b.z - a.z) * i + (c.z - a.z) * j) / steps
      );

      for (let face = 0; face < vertexCount; face += 3) {
        const ia = index ? index.getX(face) : face;
        const ib = index ? index.getX(face + 1) : face + 1;
        const ic = index ? index.getX(face + 2) : face + 2;
        const a = new THREE.Vector3(attr.getX(ia), attr.getY(ia), attr.getZ(ia));
        const b = new THREE.Vector3(attr.getX(ib), attr.getY(ib), attr.getZ(ib));
        const c = new THREE.Vector3(attr.getX(ic), attr.getY(ic), attr.getZ(ic));
        const axialSpan = Math.max(
          Math.abs(a.getComponent(axis) - b.getComponent(axis)),
          Math.abs(b.getComponent(axis) - c.getComponent(axis)),
          Math.abs(c.getComponent(axis) - a.getComponent(axis))
        );
        const steps = Math.min(24, Math.max(1, Math.ceil(axialSpan / maxAxialStep)));
        for (let i = 0; i < steps; i++) {
          for (let j = 0; j < steps - i; j++) {
            const p00 = interpolate(a, b, c, i, j, steps);
            const p10 = interpolate(a, b, c, i + 1, j, steps);
            const p01 = interpolate(a, b, c, i, j + 1, steps);
            appendTriangle(p00, p10, p01);
            if (j < steps - i - 1) {
              const p11 = interpolate(a, b, c, i + 1, j + 1, steps);
              appendTriangle(p10, p11, p01);
            }
          }
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      return geometry;
    }

    function normalizeFlexibleBends(opts = {}) {
      const isValidBend = bend => Array.isArray(bend) && bend.length === 3 && bend.every(Number.isFinite);
      if (Array.isArray(opts.flexBends) && opts.flexBends.length === 3 && opts.flexBends.every(isValidBend)) {
        return opts.flexBends.map(bend => bend.slice());
      }
      const legacyCenterBend = isValidBend(opts.flexBend) ? opts.flexBend.slice() : [0, 0, 0];
      return [[0, 0, 0], legacyCenterBend, [0, 0, 0]];
    }

    function normalizeFlexibleCurveBends(value) {
      const bend = Array.isArray(value) && value.length === 3
        ? value
        : Array.isArray(value) && value.length > 0 && Array.isArray(value[0]) ? value[0] : null;
      return Array.isArray(bend) && bend.length === 3 && bend.every(Number.isFinite)
        ? bend.slice()
        : [0, 0, 0];
    }

    function getFlexibleEndpoints(inst) {
      const geom = inst.flexBaseGeometry;
      geom.computeBoundingBox();
      const box = geom.boundingBox;
      const axis = inst.flexAxisIndex;
      const center = box.getCenter(new THREE.Vector3());
      const endpoints = [center.clone(), center.clone()];
      const bounds = [box.min.getComponent(axis), box.max.getComponent(axis)];
      endpoints[0].setComponent(axis, bounds[0]);
      endpoints[1].setComponent(axis, bounds[1]);
      const anchoredEnds = [false, false];
      const part = state.partsCatalog.find(item => item.id === inst.partId);
      const endPorts = [0, 1].map(endIndex => (part?.ports || [])
        .filter(port => port.type === 'slot')
        .sort((a, b) => Math.abs(a.pos[axis] - bounds[endIndex]) - Math.abs(b.pos[axis] - bounds[endIndex]))[0]);
      (inst.flexAnchors || []).forEach((anchor, endIndex) => {
        if (!anchor) return;
        const support = state.sceneInstances.find(item => item.uid === anchor.instanceUid);
        if (!support || !support.mesh || support.isFlexible) return;
        const port = getInstanceWorldPorts(support).find(item => item.index === anchor.portIndex);
        if (!port) return;
        anchoredEnds[endIndex] = true;
        const inset = endPorts[endIndex] ? Math.abs(endPorts[endIndex].pos[axis] - bounds[endIndex]) : 0;
        const endpointWorld = port.worldPos.clone().addScaledVector(port.worldDir, -inset);
        endpoints[endIndex].copy(inst.mesh.worldToLocal(endpointWorld));
      });
      const bend = new THREE.Vector3(...(inst.flexCurveBends || [0, 0, 0]));
      if (bend.lengthSq() > 0.0001) {
        const chord = endpoints[1].clone().sub(endpoints[0]);
        const chordLength = chord.length();
        const rodLength = Math.max(bounds[1] - bounds[0], 0.001);
        const bendHeight = Math.min(bend.length(), rodLength * 0.46);
        const halfArc = rodLength * 0.46;
        const inset = halfArc - Math.sqrt(Math.max(0, halfArc * halfArc - bendHeight * bendHeight));
        if (chordLength > 0.001 && inset > 0) {
          chord.normalize();
          if (!anchoredEnds[0]) endpoints[0].addScaledVector(chord, inset);
          if (!anchoredEnds[1]) endpoints[1].addScaledVector(chord, -inset);
        }
      }
      return endpoints;
    }

    function getFlexibleAutoSag(inst, start, end) {
      if (inst.flexIgnoreAutoSag) return new THREE.Vector3();
      const bothEndsSupported = inst.flexAnchors?.length === 2 && inst.flexAnchors.every(anchor => {
        if (!anchor) return false;
        const support = state.sceneInstances.find(item => item.uid === anchor.instanceUid);
        return Boolean(support?.mesh && !support.isFlexible && getInstanceWorldPorts(support).some(port => port.index === anchor.portIndex));
      });
      if (!bothEndsSupported) return new THREE.Vector3();

      const axis = inst.flexAxisIndex;
      const box = inst.flexBaseGeometry.boundingBox;
      const rodLength = box.max.getComponent(axis) - box.min.getComponent(axis);
      const chord = end.clone().sub(start);
      const chordLength = chord.length();
      if (chordLength <= 0.001 || chordLength >= rodLength) return new THREE.Vector3();

      const sag = Math.sqrt((3 * chordLength * (rodLength - chordLength)) / 8);
      const localDown = new THREE.Vector3(0, -1, 0).applyQuaternion(inst.mesh.quaternion.clone().invert());
      const chordDirection = chord.normalize();
      const bendDirection = localDown.addScaledVector(chordDirection, -localDown.dot(chordDirection));
      if (bendDirection.lengthSq() < 0.0001) {
        const perpendicular = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]
          .sort((a, b) => Math.abs(a.dot(chordDirection)) - Math.abs(b.dot(chordDirection)))[0];
        bendDirection.copy(perpendicular);
        bendDirection.addScaledVector(chordDirection, -bendDirection.dot(chordDirection));
      }
      return bendDirection.lengthSq() > 0.0001
        ? bendDirection.normalize().multiplyScalar(Math.min(sag, rodLength * 0.18))
        : new THREE.Vector3();
    }

    function getFlexibleEndpointDirections(inst) {
      const axis = new THREE.Vector3().setComponent(inst.flexAxisIndex, 1);
      const directions = [axis.clone(), axis.clone().negate()];
      inst.mesh.updateMatrixWorld(true);
      (inst.flexAnchors || []).forEach((anchor, endIndex) => {
        if (!anchor) return;
        const support = state.sceneInstances.find(item => item.uid === anchor.instanceUid);
        if (!support?.mesh || support.isFlexible) return;
        const port = getInstanceWorldPorts(support).find(item => item.index === anchor.portIndex);
        if (!port) return;
        directions[endIndex] = port.worldDir.clone()
          .transformDirection(inst.mesh.matrixWorld.clone().invert())
          .normalize();
      });
      return directions;
    }

    function createFlexibleCurveInfo(inst) {
      const endpoints = getFlexibleEndpoints(inst);
      const [start, end] = endpoints;
      const box = inst.flexBaseGeometry.boundingBox;
      const axis = inst.flexAxisIndex;
      const rodLength = Math.max(box.max.getComponent(axis) - box.min.getComponent(axis), 0.001);
      const endpointsCenter = start.clone().add(end).multiplyScalar(0.5);
      const baseCenter = endpointsCenter.clone().add(getFlexibleAutoSag(inst, start, end));
      const center = baseCenter.clone().add(new THREE.Vector3(...(inst.flexCurveBends || [0, 0, 0])));
      // El punto draggable representa el centro real del arco. En una curva cuadrática,
      // el punto de control está al doble del desplazamiento del punto medio.
      const quadraticControl = center.clone().multiplyScalar(2).sub(endpointsCenter);
      const curve = new THREE.QuadraticBezierCurve3(start, quadraticControl, end);
      return {
        endpoints,
        curve,
        controlPoints: [center],
        baseControlPoints: [baseCenter],
      };
    }

    function sampleFlexibleCurve(info, axialFraction) {
      const u = THREE.MathUtils.clamp(axialFraction, 0, 1);
      return {
        point: info.curve.getPoint(u),
        tangent: info.curve.getTangent(u).normalize()
      };
    }

    function getFlexibleLocalFrame(inst, localPoint) {
      const geom = inst.flexBaseGeometry;
      geom.computeBoundingBox();
      const box = geom.boundingBox;
      const axis = inst.flexAxisIndex;
      const baseStart = box.min.getComponent(axis);
      const baseEnd = box.max.getComponent(axis);
      const length = Math.max(baseEnd - baseStart, 0.001);
      const curveInfo = createFlexibleCurveInfo(inst);
      const u = THREE.MathUtils.clamp((localPoint.getComponent(axis) - baseStart) / length, 0, 1);
      const sample = sampleFlexibleCurve(curveInfo, u);
      const baseCenter = box.getCenter(new THREE.Vector3());
      baseCenter.setComponent(axis, THREE.MathUtils.lerp(baseStart, baseEnd, u));
      const axisDirection = new THREE.Vector3().setComponent(axis, 1);
      const rotation = new THREE.Quaternion().setFromUnitVectors(axisDirection, sample.tangent);
      const position = sample.point.add(localPoint.clone().sub(baseCenter).applyQuaternion(rotation));
      return { position, rotation };
    }

    function deformFlexibleInstance(inst, updateEdges = true) {
      if (!inst?.isFlexible || !inst.mesh || !inst.flexBaseGeometry) return;
      const base = inst.flexBaseGeometry;
      base.computeBoundingBox();
      const box = base.boundingBox;
      const axis = inst.flexAxisIndex;
      const start = box.min.getComponent(axis);
      const end = box.max.getComponent(axis);
      const length = Math.max(end - start, 0.001);
      const axisDir = new THREE.Vector3(); axisDir.setComponent(axis, 1);
      const curveInfo = createFlexibleCurveInfo(inst);
      const src = base.attributes.position;
      const dstGeometry = inst.mesh.geometry;
      const dst = dstGeometry.attributes.position;
      const transforms = new Map();
      for (let i = 0; i < src.count; i++) {
        const original = new THREE.Vector3(src.getX(i), src.getY(i), src.getZ(i));
        const u = THREE.MathUtils.clamp((original.getComponent(axis) - start) / length, 0, 1);
        const key = Math.round(u * 10000);
        let transform = transforms.get(key);
        if (!transform) {
          const baseCenter = box.getCenter(new THREE.Vector3());
          baseCenter.setComponent(axis, THREE.MathUtils.lerp(start, end, u));
          const sample = sampleFlexibleCurve(curveInfo, u);
          const rotation = new THREE.Quaternion().setFromUnitVectors(axisDir, sample.tangent);
          const bentCenter = sample.point;
          transform = { baseCenter, bentCenter, rotation };
          transforms.set(key, transform);
        }
        const bent = original.sub(transform.baseCenter).applyQuaternion(transform.rotation).add(transform.bentCenter);
        dst.setXYZ(i, bent.x, bent.y, bent.z);
      }
      dst.needsUpdate = true;
      dstGeometry.computeVertexNormals();
      dstGeometry.computeBoundingBox();
      dstGeometry.computeBoundingSphere();
      const edges = inst.mesh.getObjectByName('partEdges');
      if (edges) {
        if (updateEdges) {
          edges.geometry.dispose();
          edges.geometry = new THREE.EdgesGeometry(dstGeometry, 32);
          edges.visible = document.getElementById('chkLayerEdges')?.checked ?? true;
          inst.flexEdgesDirty = false;
        } else {
          edges.visible = false;
          inst.flexEdgesDirty = true;
        }
      }
      updateFlexibleHandles(inst);
      inst.flexLastEndpoints = getFlexibleEndpoints(inst).map(point => point.clone());
      inst.flexLastEndpointDirections = getFlexibleEndpointDirections(inst).map(direction => direction.clone());
    }

    function refreshFlexibleInstanceEdges(inst) {
      if (!inst?.isFlexible || !inst.flexEdgesDirty) return;
      const edges = inst.mesh.getObjectByName('partEdges');
      if (!edges) return;
      edges.geometry.dispose();
      edges.geometry = new THREE.EdgesGeometry(inst.mesh.geometry, 32);
      edges.visible = document.getElementById('chkLayerEdges')?.checked ?? true;
      inst.flexEdgesDirty = false;
    }

    function refreshAllFlexibleInstanceEdges() {
      state.sceneInstances.forEach(refreshFlexibleInstanceEdges);
    }

    function updateAnchoredFlexibleRods() {
      if (!state.anchoredFlexibleRodsDirty) return;
      state.anchoredFlexibleRodsDirty = false;
      state.sceneInstances.forEach(inst => {
        if (!inst.isFlexible || !inst.flexAnchors?.some(Boolean)) return;
        const endpoints = getFlexibleEndpoints(inst);
        const directions = getFlexibleEndpointDirections(inst);
        const changed = !inst.flexLastEndpoints || endpoints.some((point, index) => point.distanceTo(inst.flexLastEndpoints[index]) > 0.02) ||
          !inst.flexLastEndpointDirections || directions.some((direction, index) => direction.dot(inst.flexLastEndpointDirections[index]) < 0.9999);
        if (changed) deformFlexibleInstance(inst, !(dragState.isDragging || transformControls.dragging));
      });
    }

    function setHingeAngle(inst, angleDeg) {
      if (!inst?.isHinge || !inst.hingeJoint) return;
      state.anchoredFlexibleRodsDirty = true;
      captureHingeConnections(inst);
      inst.hingeAngle = THREE.MathUtils.clamp(Number(angleDeg) || 0, -110, 110);
      inst.hingeJoint.rotation.y = THREE.MathUtils.degToRad(inst.hingeAngle);
      inst.mesh.userData.hingeAngle = inst.hingeAngle;
      updateHingeAttachments(inst);
      const slider = document.getElementById('hingeAngleSlider');
      const label = document.getElementById('hingeAngleLabel');
      const quickSlider = document.getElementById('qpHingeAngleSlider');
      const quickLabel = document.getElementById('qpHingeAngleLabel');
      if (state.selectedInstance === inst) {
        if (slider) slider.value = String(Math.round(inst.hingeAngle));
        if (label) label.textContent = `${Math.round(inst.hingeAngle)}°`;
        if (quickSlider) quickSlider.value = String(Math.round(inst.hingeAngle));
        if (quickLabel) quickLabel.textContent = `${Math.round(inst.hingeAngle)}°`;
      }
      updateSceneNotesPositions();
    }

    function getHingeAnchorObject(inst, side) {
      return side === 'moving' ? inst?.hingeJoint : inst?.mesh;
    }

    function updateHingeAttachments(inst) {
      if (!inst?.isHinge || !Array.isArray(inst.hingeAttachments)) return;
      state.anchoredFlexibleRodsDirty = true;
      inst.mesh.updateMatrixWorld(true);
      inst.hingeAttachments = inst.hingeAttachments.filter(attachment => {
        const attached = state.sceneInstances.find(item => item.uid === attachment.attachedUid);
        const anchor = getHingeAnchorObject(inst, attachment.side);
        if (!attached?.mesh || !anchor || !Array.isArray(attachment.relativeMatrix) ||
            attachment.relativeMatrix.length !== 16 || !attachment.relativeMatrix.every(Number.isFinite)) return false;
        anchor.updateWorldMatrix(true, false);
        const relative = new THREE.Matrix4().fromArray(attachment.relativeMatrix);
        const world = anchor.matrixWorld.clone().multiply(relative);
        world.decompose(attached.mesh.position, attached.mesh.quaternion, attached.mesh.scale);
        attached.mesh.updateMatrixWorld(true);
        return true;
      });
    }

    function registerHingeAttachment(connection) {
      const hinge = state.sceneInstances.find(inst => inst.uid === connection.hingeUid && inst.isHinge);
      const attached = state.sceneInstances.find(inst => inst.uid === connection.attachedUid);
      const anchor = getHingeAnchorObject(hinge, connection.side);
      if (!hinge || !attached?.mesh || !anchor) return false;
      const hingePort = getInstanceWorldPorts(hinge).find(port => port.index === connection.hingePortIndex);
      const attachedPort = getInstanceWorldPorts(attached).find(port => port.index === connection.attachedPortIndex);
      if (!hingePort || !attachedPort) return false;
      state.sceneInstances.forEach(inst => {
        if (inst.isHinge) inst.hingeAttachments = (inst.hingeAttachments || []).filter(item => item.attachedUid !== attached.uid);
      });
      hinge.mesh.updateMatrixWorld(true);
      anchor.updateWorldMatrix(true, false);
      attached.mesh.updateMatrixWorld(true);
      const relativeMatrix = anchor.matrixWorld.clone().invert().multiply(attached.mesh.matrixWorld);
      hinge.hingeAttachments.push({
        hingePortIndex: connection.hingePortIndex,
        attachedUid: attached.uid,
        attachedPortIndex: connection.attachedPortIndex,
        side: connection.side,
        relativeMatrix: relativeMatrix.toArray()
      });
      updateHingeAttachments(hinge);
      return true;
    }

    function captureHingeConnections(hinge) {
      if (!hinge?.isHinge || hinge.hingeConnectionsCaptured) return;
      const hingePorts = getInstanceWorldPorts(hinge).filter(port => ['fixed', 'moving'].includes(port.raw.hingeSide));
      state.sceneInstances.forEach(attached => {
        if (attached === hinge || !attached.mesh?.visible || hinge.hingeAttachments.some(item => item.attachedUid === attached.uid)) return;
        const attachedPorts = getInstanceWorldPorts(attached);
        for (const hingePort of hingePorts) {
          const attachedPort = attachedPorts.find(port => arePortsConnected(hingePort, port));
          if (!attachedPort) continue;
          registerHingeAttachment({
            hingeUid: hinge.uid,
            hingePortIndex: hingePort.index,
            side: hingePort.raw.hingeSide,
            attachedUid: attached.uid,
            attachedPortIndex: attachedPort.index
          });
          break;
        }
      });
      hinge.hingeConnectionsCaptured = true;
    }

    function updateHingeAttachmentsForMoved(instances) {
      state.anchoredFlexibleRodsDirty = true;
      instances.filter(inst => inst?.isHinge).forEach(updateHingeAttachments);
    }

    function releaseHingeAttachmentsForMoved(instances, detachAcrossBoundary = false) {
      const moved = new Set(instances);
      state.sceneInstances.forEach(hinge => {
        if (!hinge.isHinge || !Array.isArray(hinge.hingeAttachments)) return;
        hinge.hingeAttachments = hinge.hingeAttachments.filter(attachment => {
          const attached = state.sceneInstances.find(item => item.uid === attachment.attachedUid);
          const hingeMoved = moved.has(hinge);
          const attachedMoved = moved.has(attached);
          return detachAcrossBoundary ? hingeMoved === attachedMoved : hingeMoved || !attachedMoved;
        });
      });
    }

    function getInstanceWorldPorts(inst) {
      const part = state.partsCatalog.find(p => p.id === inst.partId);
      if (!part || !part.ports) return [];
      inst.mesh.updateMatrixWorld(true);
      return part.ports.map((p, index) => {
        const localPos = new THREE.Vector3(...p.pos);
        const localDir = new THREE.Vector3(...p.dir);
        let localAxisDir = p.axisDir ? new THREE.Vector3(...p.axisDir) : null;
        if (inst.isFlexible) {
          const frame = getFlexibleLocalFrame(inst, localPos);
          localPos.copy(frame.position);
          localDir.applyQuaternion(frame.rotation);
          if (localAxisDir) localAxisDir.applyQuaternion(frame.rotation);
        } else if (inst.isHinge && p.hingeSide === 'moving' && inst.hingeJoint) {
          inst.hingeJoint.updateMatrix();
          localPos.sub(inst.hingeJoint.position).applyMatrix4(inst.hingeJoint.matrix);
          localDir.applyQuaternion(inst.hingeJoint.quaternion);
          if (localAxisDir) localAxisDir.applyQuaternion(inst.hingeJoint.quaternion);
        }
        const worldPos = localPos.applyMatrix4(inst.mesh.matrixWorld);
        const worldDir = localDir.transformDirection(inst.mesh.matrixWorld).normalize();
        const out = { type: p.type, worldPos, worldDir, index, inst, raw: p };
        if (localAxisDir) {
          out.worldAxisDir = localAxisDir.transformDirection(inst.mesh.matrixWorld).normalize();
          out.halfLength = p.halfLength || 18;
          out.forceFitHalfLength = p.forceFitHalfLength || out.halfLength;
          out.forceFitMinOffset = p.forceFitMinOffset ?? -out.forceFitHalfLength;
          out.forceFitMaxOffset = p.forceFitMaxOffset ?? out.forceFitHalfLength;
        }
        return out;
      });
    }

    function arePortsConnected(pa, pb, maxDistance = 4) {
      const slotPair = pa.type === 'slot' && pb.type === 'slot';
      const clipHolePair = (pa.type === 'clip' && pb.type === 'hole') || (pa.type === 'hole' && pb.type === 'clip');
      const clipSlotPair = (pa.type === 'clip' && pb.type === 'slot') || (pa.type === 'slot' && pb.type === 'clip');
      if (!slotPair && !clipHolePair && !clipSlotPair) return false;
      if (slotPair) {
        return pa.worldPos.distanceTo(pb.worldPos) <= maxDistance && pa.worldDir.dot(pb.worldDir) <= -0.75;
      }
      const rod = pa.type === 'clip' ? pa : pb;
      const axisDirection = (rod.worldAxisDir || rod.worldDir).clone().normalize();
      if (clipSlotPair) {
        const connectorSlot = pa.type === 'slot' ? pa : pb;
        const axisPart = state.partsCatalog.find(part => part.id === rod.inst?.partId);
        const connectorPart = state.partsCatalog.find(part => part.id === connectorSlot.inst?.partId);
        if (axisPart?.category !== 'Ejes' || axisPart.allowsForceFit === false || connectorPart?.category !== 'Conectores') return false;
        // A presión: se fija el puerto elegido sobre el eje y se permite deslizarlo longitudinalmente.
        if (Math.abs(axisDirection.dot(connectorSlot.worldDir)) > 0.4) return false;
        const betweenPorts = connectorSlot.worldPos.clone().sub(rod.worldPos);
        const axialOffset = betweenPorts.dot(axisDirection);
        const axialDistance = Math.abs(axialOffset);
        const radialDistance = Math.sqrt(Math.max(0, betweenPorts.lengthSq() - axialDistance * axialDistance));
        return radialDistance <= maxDistance && axialOffset >= rod.forceFitMinOffset && axialOffset <= rod.forceFitMaxOffset;
      }
      const hole = pa.type === 'hole' ? pa : pb;
      if (Math.abs(axisDirection.dot(hole.worldDir)) < 0.85) return false;
      const betweenPorts = hole.worldPos.clone().sub(rod.worldPos);
      const axialDistance = Math.abs(betweenPorts.dot(axisDirection));
      const radialDistance = Math.sqrt(Math.max(0, betweenPorts.lengthSq() - axialDistance * axialDistance));
      return radialDistance <= maxDistance && axialDistance <= (rod.halfLength || 18) + maxDistance;
    }

    function evaluateAndApplyKnexSnap(movingInst, rawTargetPos) {
      snapIndicatorRing.visible = false;
      snapConnectorLine.visible = false;
      if (dragState.instance === movingInst) dragState.pendingFlexConnection = null;
      if (!state.portSnapEnabled) return rawTargetPos;

      const movingMembers = new Set(dragState.isDragging && dragState.members.length
        ? dragState.members
        : getActiveSelectionMembers());
      if (movingMembers.size === 0) movingMembers.add(movingInst);

      const originalPos = movingInst.mesh.position.clone();
      movingInst.mesh.position.copy(rawTargetPos);
      const movingPorts = getInstanceWorldPorts(movingInst);
      movingInst.mesh.position.copy(originalPos);

      const targetPorts = [];
      state.sceneInstances.forEach(other => {
        if (movingMembers.has(other) || !other.mesh.visible) return;
        targetPorts.push(...getInstanceWorldPorts(other));
      });

      let bestSlotCandidate = null;
      let bestOtherCandidate = null;

      for (const mp of movingPorts) {
        for (const tp of targetPorts) {
          // 1) Ranura con Ranura (Eje <-> Conector)
          if (mp.type === 'slot' && tp.type === 'slot') {
            const dist = mp.worldPos.distanceTo(tp.worldPos);
            if (dist < 11.5) {
              const targetDir = tp.worldDir.clone().negate();
              const rotQuat = new THREE.Quaternion().setFromUnitVectors(mp.worldDir, targetDir);
              const rotatedLocalOffset = mp.worldPos.clone().sub(rawTargetPos).applyQuaternion(rotQuat);
              const snappedPos = tp.worldPos.clone().sub(rotatedLocalOffset);
              const score = dist;
              if (!bestSlotCandidate || score < bestSlotCandidate.score) {
                bestSlotCandidate = { score, snappedPos, rotQuat, anchorPos: tp.worldPos.clone(), label: 'Conexión Directa (Ranura)', movingPort: mp, targetPort: tp };
              }
            }
          }
          // 2) Eje a través del Agujero Central
          else if ((mp.type === 'clip' && tp.type === 'slot') || (mp.type === 'slot' && tp.type === 'clip')) {
            const axisPort = mp.type === 'clip' ? mp : tp;
            const connectorSlot = mp.type === 'slot' ? mp : tp;
            const axisPart = state.partsCatalog.find(part => part.id === axisPort.inst?.partId);
            const connectorPart = state.partsCatalog.find(part => part.id === connectorSlot.inst?.partId);
            const axisDir = axisPort.worldAxisDir || axisPort.worldDir;
            if (axisPart?.category === 'Ejes' && axisPart.allowsForceFit !== false && connectorPart?.category === 'Conectores' &&
                Math.abs(axisDir.dot(connectorSlot.worldDir)) <= 0.4) {
              const fromAxis = connectorSlot.worldPos.clone().sub(axisPort.worldPos);
              const axialOffset = fromAxis.dot(axisDir);
              const closestOnAxis = axisPort.worldPos.clone().addScaledVector(axisDir, axialOffset);
              const radialDistance = connectorSlot.worldPos.distanceTo(closestOnAxis);
              if (radialDistance < 11.5 && axialOffset >= axisPort.forceFitMinOffset && axialOffset <= axisPort.forceFitMaxOffset) {
                const translation = mp.type === 'slot'
                  ? closestOnAxis.clone().sub(connectorSlot.worldPos)
                  : connectorSlot.worldPos.clone().sub(closestOnAxis);
                const snappedPos = rawTargetPos.clone().add(translation);
                if (!bestOtherCandidate || radialDistance < bestOtherCandidate.score) {
                  bestOtherCandidate = {
                    score: radialDistance,
                    snappedPos,
                    rotQuat: new THREE.Quaternion(),
                    anchorPos: axisPort.worldPos.clone().addScaledVector(axisDir, axialOffset),
                    label: 'Conexión a fuerza (eje-conector)',
                    movingPort: mp,
                    targetPort: tp
                  };
                }
              }
            }
          }
          else if ((mp.type === 'clip' && tp.type === 'hole') || (mp.type === 'hole' && tp.type === 'clip')) {
            const rodPort = mp.type === 'clip' ? mp : tp;
            const holePort = mp.type === 'hole' ? mp : tp;
            const dist = rodPort.worldPos.distanceTo(holePort.worldPos);
            if (dist < 10.5) {
              const axisDir = rodPort.worldAxisDir || rodPort.worldDir;
              const alignSign = axisDir.dot(holePort.worldDir) >= 0 ? 1 : -1;
              const desiredAxis = holePort.worldDir.clone().multiplyScalar(alignSign);
              const rotQuat = new THREE.Quaternion().setFromUnitVectors(axisDir, desiredAxis);
              const rotatedOffset = rodPort.worldPos.clone().sub(rawTargetPos).applyQuaternion(rotQuat);
              const snappedPos = mp.type === 'clip'
                ? holePort.worldPos.clone().sub(rotatedOffset)
                : rodPort.worldPos.clone().sub(mp.worldPos.clone().sub(rawTargetPos).applyQuaternion(rotQuat));
              const score = dist;
              if (!bestOtherCandidate || score < bestOtherCandidate.score) {
                bestOtherCandidate = { score, snappedPos, rotQuat, anchorPos: holePort.worldPos.clone(), label: 'A Través del Agujero' };
              }
            }
          }
        }
      }

      const chosen = bestSlotCandidate && bestOtherCandidate
        ? (bestOtherCandidate.score < bestSlotCandidate.score ? bestOtherCandidate : bestSlotCandidate)
        : bestSlotCandidate || bestOtherCandidate;
      if (chosen) {
        if (dragState.instance === movingInst) {
          dragState.pendingFlexConnection = getPendingFlexConnection(movingInst, chosen) || getPendingHingeConnection(movingInst, chosen);
        }
        movingInst.mesh.quaternion.premultiply(chosen.rotQuat);
        snapIndicatorRing.position.copy(chosen.anchorPos);
        snapIndicatorRing.lookAt(getActiveCamera().position);
        snapIndicatorRing.visible = true;

        snapConnectorLine.geometry.setFromPoints([rawTargetPos, chosen.anchorPos]);
        snapConnectorLine.visible = true;
        setStatus(`⚡ ${chosen.label}`);
        return chosen.snappedPos;
      }
      return rawTargetPos;
    }

    return { createFlexibleRodBaseGeometry, normalizeFlexibleBends, normalizeFlexibleCurveBends, getFlexibleEndpoints, getFlexibleAutoSag, getFlexibleEndpointDirections, createFlexibleCurveInfo, sampleFlexibleCurve, getFlexibleLocalFrame, deformFlexibleInstance, refreshFlexibleInstanceEdges, refreshAllFlexibleInstanceEdges, updateAnchoredFlexibleRods, setHingeAngle, getHingeAnchorObject, updateHingeAttachments, registerHingeAttachment, captureHingeConnections, updateHingeAttachmentsForMoved, releaseHingeAttachmentsForMoved, getInstanceWorldPorts, arePortsConnected, evaluateAndApplyKnexSnap };
}